use std::{fs, path::PathBuf};

use memgui_lib::storage::Storage;
use serde_json::json;

/// Files written by the Electron version, with this password in the encrypted one.
const PLAIN: &str = include_str!("fixtures/storage_plain.db");
const ENCRYPTED: &str = include_str!("fixtures/storage_encrypted.db");
const PASSWORD: &str = "sénha";

struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn folder(contents: &str) -> (Folder, Storage) {
    let dir = std::env::temp_dir().join(format!("memgui-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("database.db"), contents).unwrap();
    (Folder(dir.clone()), Storage::new(dir))
}

fn database(folder: &Folder) -> String {
    fs::read_to_string(folder.0.join("database.db")).unwrap()
}

#[test]
fn reads_files_of_the_electron_version() {
    for (contents, password) in [(PLAIN, ""), (ENCRYPTED, PASSWORD)] {
        let (_folder, storage) = folder(contents);
        assert_eq!(storage.is_encrypted().unwrap(), !password.is_empty());
        assert_eq!(storage.list(password).unwrap().len(), 3);
        assert_eq!(storage.get(password, "DARK_MODE").unwrap(), json!(true));
        let connections = storage.get(password, "CONNECTIONS").unwrap();
        assert_eq!(connections[0]["name"], "produção");
    }
}

#[test]
fn requires_the_password() {
    let (folder, storage) = folder(ENCRYPTED);
    storage.list(PASSWORD).unwrap();
    for password in ["", "wrong"] {
        let errors = [
            storage.list(password).unwrap_err(),
            storage.get(password, "LANGUAGE").unwrap_err(),
            storage.put(password, "LANGUAGE", json!("en")).unwrap_err(),
            storage.delete(password, "LANGUAGE").unwrap_err(),
        ];
        assert!(errors.iter().all(|error| error.code == "storage_locked"));
        assert!(storage.set_encryption(false, password).is_err());
    }
    let config = storage.get(PASSWORD, "__memgui_encryption__");
    assert_eq!(config.unwrap_err().code, "item_not_found");
    assert_eq!(database(&folder), ENCRYPTED);
}

#[test]
fn encrypts_and_decrypts() {
    let (folder, storage) = folder(PLAIN);
    let before = storage.list("").unwrap();
    storage.set_encryption(true, PASSWORD).unwrap();
    assert!(!database(&folder).contains("s3nha"));
    assert_eq!(storage.list(PASSWORD).unwrap(), before);

    storage.put(PASSWORD, "NEW", json!("top secret")).unwrap();
    storage.delete(PASSWORD, "LANGUAGE").unwrap();
    assert!(!database(&folder).contains("top secret"));
    let reopened = Storage::new(folder.0.clone());
    assert_eq!(reopened.get(PASSWORD, "NEW").unwrap(), json!("top secret"));
    assert!(reopened.get(PASSWORD, "LANGUAGE").is_err());

    reopened.set_encryption(false, PASSWORD).unwrap();
    assert!(!storage.is_encrypted().unwrap());
    assert_eq!(storage.get("", "NEW").unwrap(), json!("top secret"));
}

#[test]
fn starts_empty_and_replaces_items() {
    let (folder, _) = folder("");
    let storage = Storage::new(folder.0.join("new"));
    assert!(storage.list("").unwrap().is_empty());
    storage.put("", "A", json!(1)).unwrap();
    storage.put("", "A", json!({ "b": null })).unwrap();
    assert_eq!(storage.list("").unwrap().len(), 1);
    assert_eq!(storage.get("", "A").unwrap(), json!({ "b": null }));
}

#[test]
fn follows_the_log_and_keeps_damaged_lines() {
    let log = concat!(
        "{\"$$indexCreated\":{\"fieldName\":\"key\"}}\n",
        "{\"key\":\"A\",\"value\":1,\"_id\":\"1\"}\n",
        "{\"key\":\"B\",\"value\":1,\"_id\":\"2\"}\n",
        "{\"key\":\"A\",\"value\":2,\"_id\":\"1\"}\n",
        "{\"$$deleted\":true,\"_id\":\"2\"}\n",
        "{\"key\":\"C\",\"val",
    );
    let (folder, storage) = folder(log);
    assert_eq!(storage.list("").unwrap().len(), 1);
    storage.put("", "D", json!(4)).unwrap();
    assert_eq!(storage.get("", "A").unwrap(), json!(2));
    let backup = fs::read_to_string(folder.0.join("database.db.damaged")).unwrap();
    assert_eq!(backup, log);
}
