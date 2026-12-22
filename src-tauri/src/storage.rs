//! Settings and saved connections, optionally encrypted with a password.
//!
//! The file is the one the Electron version creates with NeDB: a JSON document per line,
//! where a later line replaces an earlier one with the same `_id`. Both versions of the app
//! must be able to read it, so the format must not change.

use std::{
    fs::{self, File},
    io::{ErrorKind, Write},
    path::PathBuf,
    sync::Mutex,
};

use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Generate},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::connections::{Error, Result};

const ENCRYPTION_KEY: &str = "__memgui_encryption__";
const TAG_BYTES: usize = 16;

type Record = Map<String, Value>;

#[derive(Debug, PartialEq, Serialize)]
pub struct Item {
    pub key: String,
    pub value: Value,
}

pub struct Storage {
    dir: PathBuf,
    /// The last password that worked, to not derive its key at every call.
    /// The lock also keeps two calls from rewriting the file at the same time.
    unlocked: Mutex<Option<Unlocked>>,
}

struct Unlocked {
    password: String,
    salt: String,
    cipher: Aes256Gcm,
}

impl Storage {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            unlocked: Mutex::default(),
        }
    }

    pub fn is_encrypted(&self) -> Result<bool> {
        let _guard = self.unlocked.lock().unwrap();
        Ok(encryption(&self.read()?).is_some())
    }

    pub fn set_encryption(&self, enabled: bool, password: &str) -> Result<()> {
        if password.is_empty() {
            return Err(Error::invalid("the password cannot be empty"));
        }
        let mut unlocked = self.unlocked.lock().unwrap();
        let mut records = self.read()?;
        if encryption(&records).is_some() {
            let cipher = unlock(&mut unlocked, &records, password)?;
            if enabled {
                return Ok(());
            }
            for record in &mut records {
                let value = decrypt(record, cipher)?;
                *record = new_record(record, value);
            }
            records.retain(|record| key_of(record) != ENCRYPTION_KEY);
            self.write(&records)?;
            *unlocked = None;
        } else if enabled {
            // Random enough for a salt, which only has to be unique.
            let salt = Uuid::new_v4().into_bytes();
            let (cipher, verifier) = derive(password, &salt);
            for record in &mut records {
                encrypt(record, &cipher)?;
            }
            let config = json!({
                "enabled": true,
                "salt": STANDARD.encode(salt),
                "verifier": STANDARD.encode(verifier),
                "version": 1,
            });
            records.retain(|record| key_of(record) != ENCRYPTION_KEY);
            records.push(create_record(ENCRYPTION_KEY, config));
            self.write(&records)?;
        }
        Ok(())
    }

    pub fn list(&self, password: &str) -> Result<Vec<Item>> {
        let mut unlocked = self.unlocked.lock().unwrap();
        let records = self.read()?;
        let cipher = open(&mut unlocked, &records, password)?;
        let items = records
            .iter()
            .filter(|record| key_of(record) != ENCRYPTION_KEY)
            .map(|record| {
                Ok(Item {
                    key: key_of(record).to_owned(),
                    value: read_value(record, cipher)?,
                })
            });
        items.collect()
    }

    pub fn get(&self, password: &str, key: &str) -> Result<Value> {
        let mut unlocked = self.unlocked.lock().unwrap();
        let records = self.read()?;
        let cipher = open(&mut unlocked, &records, password)?;
        let record = records
            .iter()
            .find(|record| key_of(record) == key && key != ENCRYPTION_KEY)
            .ok_or_else(|| Error::new("item_not_found", "item not found"))?;
        read_value(record, cipher)
    }

    pub fn put(&self, password: &str, key: &str, value: Value) -> Result<()> {
        self.replace(password, key, Some(value))
    }

    pub fn delete(&self, password: &str, key: &str) -> Result<()> {
        self.replace(password, key, None)
    }

    fn replace(&self, password: &str, key: &str, value: Option<Value>) -> Result<()> {
        if key == ENCRYPTION_KEY {
            return Err(Error::invalid("this key is reserved"));
        }
        let mut unlocked = self.unlocked.lock().unwrap();
        let mut records = self.read()?;
        let cipher = open(&mut unlocked, &records, password)?;
        records.retain(|record| key_of(record) != key);
        if let Some(value) = value {
            records.push(create_record(key, value));
        }
        if let Some(cipher) = cipher {
            // All of them: the Electron version may have stopped halfway through.
            for record in &mut records {
                encrypt(record, cipher)?;
            }
        }
        self.write(&records)
    }

    fn file(&self) -> PathBuf {
        self.dir.join("database.db")
    }

    /// Where a new version is written before it replaces the file. NeDB uses the same name.
    fn temporary_file(&self) -> PathBuf {
        self.dir.join("database.db~")
    }

    fn read(&self) -> Result<Vec<Record>> {
        let mut contents = Vec::new();
        for file in [self.file(), self.temporary_file()] {
            match fs::read(&file) {
                Ok(bytes) => {
                    contents = bytes;
                    break;
                }
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(failed(error)),
            }
        }
        let mut records: Vec<Record> = Vec::new();
        let mut damaged = false;
        for line in contents.split(|byte| *byte == b'\n') {
            if line.trim_ascii().is_empty() {
                continue;
            }
            let Ok(record) = serde_json::from_slice::<Record>(line) else {
                damaged = true;
                continue;
            };
            let Some(id) = record.get("_id") else {
                continue; // An index definition.
            };
            records.retain(|other| other.get("_id") != Some(id));
            if record.get("$$deleted") != Some(&Value::Bool(true)) {
                records.push(record);
            }
        }
        if damaged {
            // The next write leaves the damaged lines out, so keep a copy of them.
            let backup = self.dir.join("database.db.damaged");
            if !backup.exists() {
                fs::write(backup, &contents).map_err(failed)?;
            }
        }
        Ok(records)
    }

    fn write(&self, records: &[Record]) -> Result<()> {
        let mut contents = String::new();
        for record in records {
            contents += &serde_json::to_string(record).map_err(failed)?;
            contents.push('\n');
        }
        fs::create_dir_all(&self.dir).map_err(failed)?;
        let temporary = self.temporary_file();
        let mut options = File::options();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        // It may have passwords, so other users must not read it.
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&temporary).map_err(failed)?;
        file.write_all(contents.as_bytes()).map_err(failed)?;
        file.sync_all().map_err(failed)?;
        drop(file);
        fs::rename(temporary, self.file()).map_err(failed)
    }
}

fn create_record(key: &str, value: Value) -> Record {
    let id = Uuid::new_v4().simple().to_string();
    Record::from_iter([
        ("key".to_owned(), key.into()),
        ("value".to_owned(), value),
        ("_id".to_owned(), id.into()),
    ])
}

/// Same key and `_id`, without the fields of an encrypted record.
fn new_record(record: &Record, value: Value) -> Record {
    let mut new = create_record(key_of(record), value);
    new.insert("_id".to_owned(), record["_id"].clone());
    new
}

fn key_of(record: &Record) -> &str {
    text(record, "key")
}

fn text<'a>(record: &'a Record, field: &str) -> &'a str {
    record.get(field).and_then(Value::as_str).unwrap_or("")
}

/// The salt and the verifier of the password, when the storage is encrypted.
fn encryption(records: &[Record]) -> Option<(&str, &str)> {
    let record = records
        .iter()
        .find(|record| key_of(record) == ENCRYPTION_KEY)?;
    let config = record.get("value")?.as_object()?;
    if config.get("enabled") != Some(&Value::Bool(true)) {
        return None;
    }
    Some((
        config.get("salt")?.as_str()?,
        config.get("verifier")?.as_str()?,
    ))
}

/// Returns `None` when the storage is not encrypted.
fn open<'a>(
    unlocked: &'a mut Option<Unlocked>,
    records: &[Record],
    password: &str,
) -> Result<Option<&'a Aes256Gcm>> {
    match encryption(records) {
        Some(_) => unlock(unlocked, records, password).map(Some),
        None => Ok(None),
    }
}

fn unlock<'a>(
    unlocked: &'a mut Option<Unlocked>,
    records: &[Record],
    password: &str,
) -> Result<&'a Aes256Gcm> {
    let (salt, verifier) = encryption(records).ok_or_else(wrong_password)?;
    let is_current = |current: &Unlocked| current.password == password && current.salt == salt;
    if !unlocked.as_ref().is_some_and(is_current) {
        if password.is_empty() {
            return Err(wrong_password());
        }
        let (cipher, derived) = derive(password, &decode(salt)?);
        if decode(verifier)? != derived {
            return Err(wrong_password());
        }
        *unlocked = Some(Unlocked {
            password: password.to_owned(),
            salt: salt.to_owned(),
            cipher,
        });
    }
    Ok(&unlocked.as_ref().expect("just unlocked").cipher)
}

/// The first half of the derived bytes is the key, the other half verifies the password.
fn derive(password: &str, salt: &[u8]) -> (Aes256Gcm, [u8; 32]) {
    // The defaults of Node: N = 16384, r = 8, p = 1.
    let params = scrypt::Params::new(14, 8, 1).expect("valid parameters");
    let mut derived = [0; 64];
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut derived).expect("valid length");
    let (key, verifier) = derived.split_at(32);
    let cipher = Aes256Gcm::new_from_slice(key).expect("32 bytes");
    (cipher, verifier.try_into().expect("32 bytes"))
}

/// Leaves the configuration and records already encrypted as they are.
fn encrypt(record: &mut Record, cipher: &Aes256Gcm) -> Result<()> {
    if is_encrypted(record) || key_of(record) == ENCRYPTION_KEY {
        return Ok(());
    }
    let value = serde_json::to_vec(&record["value"]).map_err(failed)?;
    let nonce = Nonce::generate();
    let mut encrypted = cipher
        .encrypt(&nonce, value.as_slice())
        .map_err(|_| failed("could not encrypt"))?;
    let tag = encrypted.split_off(encrypted.len() - TAG_BYTES);
    *record = new_record(record, STANDARD.encode(encrypted).into());
    record.insert("iv".to_owned(), STANDARD.encode(nonce).into());
    record.insert("tag".to_owned(), STANDARD.encode(tag).into());
    record.insert("encrypted".to_owned(), true.into());
    Ok(())
}

fn is_encrypted(record: &Record) -> bool {
    record.get("encrypted") == Some(&Value::Bool(true))
}

fn read_value(record: &Record, cipher: Option<&Aes256Gcm>) -> Result<Value> {
    match cipher {
        Some(cipher) => decrypt(record, cipher),
        None => Ok(record.get("value").cloned().unwrap_or_default()),
    }
}

fn decrypt(record: &Record, cipher: &Aes256Gcm) -> Result<Value> {
    if !is_encrypted(record) {
        return read_value(record, None);
    }
    let damaged = || failed("could not decrypt an item");
    let nonce: [u8; 12] = decode(text(record, "iv"))?
        .try_into()
        .map_err(|_| damaged())?;
    let mut encrypted = decode(text(record, "value"))?;
    encrypted.extend(decode(text(record, "tag"))?);
    let value = cipher
        .decrypt(&Nonce::from(nonce), encrypted.as_slice())
        .map_err(|_| damaged())?;
    serde_json::from_slice(&value).map_err(failed)
}

fn decode(base64: &str) -> Result<Vec<u8>> {
    STANDARD.decode(base64).map_err(failed)
}

fn wrong_password() -> Error {
    Error::new("storage_locked", "the storage password is missing or wrong")
}

fn failed(error: impl ToString) -> Error {
    let message = format!("storage error: {}", error.to_string());
    Error::new("storage_failed", message)
}
