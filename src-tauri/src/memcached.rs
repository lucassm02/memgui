//! Memcached client.
//!
//! With credentials it speaks the binary protocol, authenticating (SASL PLAIN) the same
//! connection that runs the commands. Without credentials it speaks the text protocol.
//! SASL PLAIN does not encrypt the password: use an SSH tunnel on untrusted networks.

use std::{collections::BTreeMap, fmt, future::Future, io, time::Duration};

use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    net::TcpStream,
    time::timeout,
};

const MAX_KEY_BYTES: usize = 250;
/// Upper bound for everything the server may send in reply to one request.
const MAX_RESPONSE_BYTES: usize = 256 * 1024 * 1024;
const MAX_LINE_BYTES: usize = 64 * 1024;
const IO_CHUNK_BYTES: usize = 64 * 1024;
/// Keeps each request small enough to be fully written before the reply is read.
const KEYS_PER_REQUEST: usize = 100;
// ponytail: the list is cut here instead of filling the memory; page it if anyone gets there.
const MAX_LISTED_KEYS: usize = 500_000;
/// Memcached reads a larger expiration as an absolute Unix timestamp.
const MAX_RELATIVE_TTL_SECONDS: u32 = 30 * 24 * 60 * 60;

const OP_SET: u8 = 0x01;
const OP_DELETE: u8 = 0x04;
const OP_FLUSH: u8 = 0x08;
const OP_NOOP: u8 = 0x0a;
const OP_GETKQ: u8 = 0x0d;
const OP_STAT: u8 = 0x10;
const OP_SASL_AUTH: u8 = 0x21;

const STATUS_OK: u16 = 0x00;
const STATUS_NOT_FOUND: u16 = 0x01;
const STATUS_AUTH_ERROR: u16 = 0x20;
const STATUS_AUTH_CONTINUE: u16 = 0x21;
const STATUS_UNKNOWN_COMMAND: u16 = 0x81;

// No `Debug` on purpose: the password must not reach the logs.
pub struct Credentials {
    pub username: String,
    pub password: String,
}

pub struct Config {
    pub host: String,
    pub port: u16,
    /// Limit for connecting and for each wait on the network, not for a whole operation.
    pub timeout: Duration,
    pub credentials: Option<Credentials>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Value {
    pub data: Vec<u8>,
    /// Opaque marker set by whoever wrote the value.
    pub flags: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyInfo {
    pub key: String,
    /// Unix timestamp in the server's clock, 0 when the key never expires.
    pub expiration: u64,
}

#[derive(Debug)]
pub enum Error {
    InvalidInput(&'static str),
    /// The server refused the username or password.
    AuthenticationFailed,
    /// No credentials were given, but the server appears to require them.
    AuthenticationRequired,
    /// Credentials were given, but the server has no SASL support enabled.
    SaslNotSupported,
    Timeout,
    /// The connection was lost, or discarded after an earlier error.
    Disconnected,
    Unsupported(&'static str),
    /// The server refused the command. The connection remains usable.
    Server(String),
    Protocol(String),
    Io(io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(detail) => write!(f, "invalid input: {detail}"),
            Self::AuthenticationFailed => f.write_str("invalid username or password"),
            Self::AuthenticationRequired => {
                f.write_str("the server appears to require authentication")
            }
            Self::SaslNotSupported => f.write_str("the server does not support SASL"),
            Self::Timeout => f.write_str("the server took too long to respond"),
            Self::Disconnected => f.write_str("connection lost"),
            Self::Unsupported(detail) => write!(f, "unsupported operation: {detail}"),
            Self::Server(detail) => write!(f, "the server refused the command: {detail}"),
            Self::Protocol(detail) => write!(f, "unexpected response: {detail}"),
            Self::Io(error) => write!(f, "network error: {error}"),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            _ => None,
        }
    }
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        use io::ErrorKind::{BrokenPipe, ConnectionAborted, ConnectionReset, UnexpectedEof};
        match error.kind() {
            BrokenPipe | ConnectionAborted | ConnectionReset | UnexpectedEof => Self::Disconnected,
            _ => Self::Io(error),
        }
    }
}

pub struct Client {
    /// Taken out while a command runs, so a failed or cancelled command can never leave
    /// half a response behind for the next one to read.
    connection: Option<Connection>,
}

impl Client {
    pub async fn connect(config: &Config) -> Result<Self> {
        let address = (config.host.as_str(), config.port);
        let stream = timed(config.timeout, TcpStream::connect(address)).await?;
        stream.set_nodelay(true)?;
        Self::connect_over(stream, config).await
    }

    /// Uses a stream that already reaches the server, such as an SSH channel.
    pub async fn connect_over(stream: impl Stream + 'static, config: &Config) -> Result<Self> {
        let mut connection = Connection {
            stream: BufReader::new(Box::new(stream)),
            timeout: config.timeout,
            binary: config.credentials.is_some(),
            budget: 0,
        };
        match &config.credentials {
            Some(credentials) => connection.authenticate(credentials).await?,
            None => connection.probe_text().await?,
        }
        Ok(Self {
            connection: Some(connection),
        })
    }

    pub fn is_connected(&self) -> bool {
        self.connection.is_some()
    }

    pub async fn get(&mut self, key: &str) -> Result<Option<Value>> {
        Ok(self.get_multi(&[key]).await?.pop().map(|(_, value)| value))
    }

    /// Returns only the keys that exist.
    pub async fn get_multi(&mut self, keys: &[&str]) -> Result<Vec<(String, Value)>> {
        for key in keys {
            validate_key(key)?;
        }
        let mut connection = self.take()?;
        let result = connection.get_multi(keys).await;
        self.finish(connection, result)
    }

    /// `ttl_seconds` counts from now; 0 never expires.
    ///
    /// When the server refuses a value for being too large, it also drops the old value.
    pub async fn set(&mut self, key: &str, value: &Value, ttl_seconds: u32) -> Result<()> {
        let mut results = self.set_multi(&[(key, value, ttl_seconds)]).await?;
        results.pop().expect("one result per item")
    }

    /// Sends every item before reading the replies, so a batch costs one round trip.
    /// The inner results tell which items the server refused, in order.
    pub async fn set_multi(&mut self, items: &[(&str, &Value, u32)]) -> Result<Vec<Result<()>>> {
        for (key, value, _) in items {
            validate_key(key)?;
            if value.data.len() > MAX_RESPONSE_BYTES {
                return Err(Error::InvalidInput("the value is too large"));
            }
        }
        let mut connection = self.take()?;
        let result = connection.set_multi(items).await;
        self.finish(connection, result)
    }

    /// Returns whether the key existed.
    pub async fn delete(&mut self, key: &str) -> Result<bool> {
        validate_key(key)?;
        let mut connection = self.take()?;
        let result = connection.delete(key).await;
        self.finish(connection, result)
    }

    pub async fn flush(&mut self) -> Result<()> {
        let mut connection = self.take()?;
        let result = connection.flush().await;
        self.finish(connection, result)
    }

    pub async fn stats(&mut self) -> Result<BTreeMap<String, String>> {
        self.stats_of("").await
    }

    pub async fn stats_slabs(&mut self) -> Result<BTreeMap<String, String>> {
        self.stats_of("slabs").await
    }

    /// Lists the keys of the server, up to `MAX_LISTED_KEYS`. The binary protocol, and
    /// therefore SASL, does not offer this.
    pub async fn list_keys(&mut self) -> Result<Vec<KeyInfo>> {
        let mut connection = self.take()?;
        let result = connection.list_keys().await;
        // The rest of a list that was cut is still on its way: drop the connection.
        if matches!(&result, Ok(keys) if keys.len() == MAX_LISTED_KEYS) {
            return result;
        }
        let mut keys = self.finish(connection, result)?;
        // Keys created through the binary protocol may not fit in the text one.
        keys.retain(|info| is_valid_key(&info.key));
        Ok(keys)
    }

    async fn stats_of(&mut self, group: &str) -> Result<BTreeMap<String, String>> {
        let mut connection = self.take()?;
        let result = connection.stats(group).await;
        self.finish(connection, result)
    }

    fn take(&mut self) -> Result<Connection> {
        self.connection.take().ok_or(Error::Disconnected)
    }

    fn finish<T>(&mut self, connection: Connection, result: Result<T>) -> Result<T> {
        // Only these outcomes guarantee that the response was read to its end.
        if matches!(
            result,
            Ok(_) | Err(Error::Server(_)) | Err(Error::Unsupported(_))
        ) {
            self.connection = Some(connection);
        }
        result
    }
}

pub trait Stream: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Stream for T {}

struct Connection {
    stream: BufReader<Box<dyn Stream>>,
    timeout: Duration,
    binary: bool,
    /// Bytes the server may still send for the current request.
    budget: usize,
}

struct Packet {
    opcode: u8,
    status: u16,
    extras: Vec<u8>,
    key: Vec<u8>,
    value: Vec<u8>,
}

impl Packet {
    fn check(self) -> Result<Self> {
        match self.status {
            STATUS_OK => Ok(self),
            STATUS_AUTH_ERROR => Err(Error::AuthenticationFailed),
            status => Err(Error::Server(format!(
                "{} (status {status})",
                lossy(&self.value)
            ))),
        }
    }
}

impl Connection {
    async fn authenticate(&mut self, credentials: &Credentials) -> Result<()> {
        let Credentials { username, password } = credentials;
        if username.contains('\0') || password.contains('\0') {
            return Err(Error::InvalidInput("credentials cannot contain NUL"));
        }
        let plain = format!("\0{username}\0{password}");
        self.send(&request(OP_SASL_AUTH, b"PLAIN", &[], plain.as_bytes()))
            .await?;
        let packet = match self.read_packet(OP_SASL_AUTH).await {
            // A text-only server answers with something that is not a binary packet.
            Err(Error::Protocol(_)) => return Err(Error::SaslNotSupported),
            other => other?,
        };
        match packet.status {
            STATUS_UNKNOWN_COMMAND => Err(Error::SaslNotSupported),
            STATUS_AUTH_CONTINUE => Err(Error::AuthenticationFailed),
            _ => packet.check().map(drop),
        }
    }

    /// Fails early when the server only accepts authenticated clients. The request must
    /// have at least 24 bytes: a binary-only server waits in silence for a full header.
    async fn probe_text(&mut self) -> Result<()> {
        match self.get_multi(&["__memgui_connection_probe__"]).await {
            Err(Error::Disconnected) => Err(Error::AuthenticationRequired),
            other => other.map(drop),
        }
    }

    async fn get_multi(&mut self, keys: &[&str]) -> Result<Vec<(String, Value)>> {
        let mut found = Vec::new();
        for keys in keys.chunks(KEYS_PER_REQUEST) {
            if self.binary {
                self.get_binary(keys, &mut found).await?;
            } else {
                self.get_text(keys, &mut found).await?;
            }
        }
        Ok(found)
    }

    async fn get_binary(&mut self, keys: &[&str], found: &mut Vec<(String, Value)>) -> Result<()> {
        // Quiet gets answer only on a hit; the no-op marks the end.
        let mut requests = Vec::new();
        for key in keys {
            requests.extend(request(OP_GETKQ, key.as_bytes(), &[], &[]));
        }
        requests.extend(request(OP_NOOP, &[], &[], &[]));
        self.send(&requests).await?;

        let mut refused = None;
        loop {
            let packet = self.read_any_packet().await?;
            match packet.opcode {
                OP_NOOP => {
                    packet.check()?;
                    return refused.map_or(Ok(()), Err);
                }
                OP_GETKQ => match packet.check() {
                    Ok(packet) => {
                        let flags = packet.extras.as_slice().try_into().map_err(|_| {
                            Error::Protocol("get response without flags".to_owned())
                        })?;
                        let value = Value {
                            data: packet.value,
                            flags: u32::from_be_bytes(flags),
                        };
                        found.push((lossy(&packet.key), value));
                    }
                    // Keep reading up to the no-op so the connection stays in sync.
                    Err(error @ Error::Server(_)) => refused = Some(error),
                    Err(error) => return Err(error),
                },
                other => return Err(unexpected_opcode(other)),
            }
        }
    }

    async fn get_text(&mut self, keys: &[&str], found: &mut Vec<(String, Value)>) -> Result<()> {
        self.send(format!("get {}\r\n", keys.join(" ")).as_bytes())
            .await?;
        loop {
            let line = self.read_line().await?;
            if line == "END" {
                return Ok(());
            }
            let mut parts = line.split(' ');
            let header = (parts.next(), parts.next(), parts.next(), parts.next());
            let (Some("VALUE"), Some(key), Some(flags), Some(length)) = header else {
                return Err(unexpected_line(&line));
            };
            let (Ok(flags), Ok(length)) = (flags.parse(), length.parse()) else {
                return Err(unexpected_line(&line));
            };
            let data = self.read_bytes(length).await?;
            if self.read_bytes(2).await? != b"\r\n" {
                return Err(Error::Protocol("value longer than announced".to_owned()));
            }
            found.push((key.to_owned(), Value { data, flags }));
        }
    }

    async fn set_multi(&mut self, items: &[(&str, &Value, u32)]) -> Result<Vec<Result<()>>> {
        // The replies are tiny, so the server never stops reading to wait for us.
        for (key, Value { data, flags }, ttl_seconds) in items {
            let expiration = expiration(*ttl_seconds);
            if self.binary {
                let extras = [flags.to_be_bytes(), expiration.to_be_bytes()].concat();
                self.send(&request(OP_SET, key.as_bytes(), &extras, data))
                    .await?;
            } else {
                let header = format!("set {key} {flags} {expiration} {}\r\n", data.len());
                self.send(&[header.as_bytes(), data, b"\r\n"].concat())
                    .await?;
            }
        }
        let mut results = Vec::with_capacity(items.len());
        for _ in items {
            match self.read_set_reply().await {
                Err(error) if !matches!(error, Error::Server(_)) => return Err(error),
                result => results.push(result),
            }
        }
        Ok(results)
    }

    async fn read_set_reply(&mut self) -> Result<()> {
        if self.binary {
            return self.read_packet(OP_SET).await?.check().map(drop);
        }
        match self.read_line().await?.as_str() {
            "STORED" => Ok(()),
            "NOT_STORED" => Err(Error::Server("NOT_STORED".to_owned())),
            line => Err(unexpected_line(line)),
        }
    }

    async fn delete(&mut self, key: &str) -> Result<bool> {
        if self.binary {
            self.send(&request(OP_DELETE, key.as_bytes(), &[], &[]))
                .await?;
            let packet = self.read_packet(OP_DELETE).await?;
            if packet.status == STATUS_NOT_FOUND {
                return Ok(false);
            }
            return packet.check().map(|_| true);
        }
        self.send(format!("delete {key}\r\n").as_bytes()).await?;
        match self.read_line().await?.as_str() {
            "DELETED" => Ok(true),
            "NOT_FOUND" => Ok(false),
            line => Err(unexpected_line(line)),
        }
    }

    async fn flush(&mut self) -> Result<()> {
        if self.binary {
            self.send(&request(OP_FLUSH, &[], &[], &[])).await?;
            return self.read_packet(OP_FLUSH).await?.check().map(drop);
        }
        self.send(b"flush_all\r\n").await?;
        match self.read_line().await?.as_str() {
            "OK" => Ok(()),
            line => Err(unexpected_line(line)),
        }
    }

    async fn stats(&mut self, group: &str) -> Result<BTreeMap<String, String>> {
        let mut stats = BTreeMap::new();
        if self.binary {
            self.send(&request(OP_STAT, group.as_bytes(), &[], &[]))
                .await?;
            loop {
                let packet = self.read_packet(OP_STAT).await?.check()?;
                if packet.key.is_empty() {
                    return Ok(stats);
                }
                stats.insert(lossy(&packet.key), lossy(&packet.value));
            }
        }
        self.send(format!("stats {group}\r\n").as_bytes()).await?;
        loop {
            let line = self.read_line().await?;
            if line == "END" {
                return Ok(stats);
            }
            let Some(stat) = line.strip_prefix("STAT ") else {
                return Err(unexpected_line(&line));
            };
            let (name, value) = stat.split_once(' ').unwrap_or((stat, ""));
            stats.insert(name.to_owned(), value.to_owned());
        }
    }

    async fn list_keys(&mut self) -> Result<Vec<KeyInfo>> {
        if self.binary {
            return Err(Error::Unsupported("listing requires the text protocol"));
        }
        // Walking the LRU queues ("all") misses items that change queue meanwhile, which
        // reading a key causes. Walking the hash table does not, but older servers lack it.
        for mode in ["hash", "all"] {
            for _ in 0..3 {
                match self.metadump(mode).await? {
                    Metadump::Keys(keys) => return Ok(keys),
                    Metadump::Busy => tokio::time::sleep(Duration::from_millis(100)).await,
                    Metadump::Unavailable => break,
                }
            }
        }
        self.cachedump().await
    }

    /// Complete, but requires Memcached 1.4.31 with the LRU crawler enabled.
    async fn metadump(&mut self, mode: &str) -> Result<Metadump> {
        self.send(format!("lru_crawler metadump {mode}\r\n").as_bytes())
            .await?;
        let mut keys = Vec::new();
        loop {
            let line = self.read_raw_line().await?;
            if let Some(info) = parse_metadump_line(&line) {
                keys.push(info);
                if keys.len() == MAX_LISTED_KEYS {
                    return Ok(Metadump::Keys(keys));
                }
            } else if line == "END" {
                return Ok(Metadump::Keys(keys));
            } else if line.starts_with("BUSY") {
                return Ok(Metadump::Busy);
            } else if line.contains("ERROR") || line.starts_with("BADCLASS") {
                return Ok(Metadump::Unavailable);
            } else if line != "OK" {
                return Err(unexpected_line(&line));
            }
        }
    }

    /// Fallback for older servers. Each slab is cut at 2 MB, and a new key takes about a
    /// second to show up.
    async fn cachedump(&mut self) -> Result<Vec<KeyInfo>> {
        let slabs = self.stats("slabs").await?;
        let mut keys = Vec::new();
        for slab_id in slabs
            .keys()
            .filter_map(|name| name.strip_suffix(":used_chunks"))
        {
            self.send(format!("stats cachedump {slab_id} 0\r\n").as_bytes())
                .await?;
            loop {
                let line = self.read_line().await?;
                if line == "END" {
                    break;
                }
                keys.push(parse_cachedump_line(&line).ok_or_else(|| unexpected_line(&line))?);
            }
        }
        Ok(keys)
    }

    async fn send(&mut self, bytes: &[u8]) -> Result<()> {
        self.budget = MAX_RESPONSE_BYTES;
        for chunk in bytes.chunks(IO_CHUNK_BYTES) {
            timed(self.timeout, self.stream.write_all(chunk)).await?;
        }
        Ok(())
    }

    async fn read_packet(&mut self, opcode: u8) -> Result<Packet> {
        let packet = self.read_any_packet().await?;
        if packet.opcode != opcode {
            return Err(unexpected_opcode(packet.opcode));
        }
        Ok(packet)
    }

    async fn read_any_packet(&mut self) -> Result<Packet> {
        // Checked before the rest of the header: a text reply may be shorter than 24 bytes.
        let magic = self.read_bytes(1).await?[0];
        if magic != 0x81 {
            return Err(Error::Protocol(format!("invalid magic {magic:#04x}")));
        }
        let header = self.read_bytes(23).await?;
        let key_length = usize::from(u16::from_be_bytes([header[1], header[2]]));
        let extras_length = usize::from(header[3]);
        let body_length = u32::from_be_bytes([header[7], header[8], header[9], header[10]]);
        let mut extras = self.read_bytes(body_length as usize).await?;
        if extras.len() < extras_length + key_length {
            return Err(Error::Protocol("inconsistent packet lengths".to_owned()));
        }
        let value = extras.split_off(extras_length + key_length);
        let key = extras.split_off(extras_length);
        Ok(Packet {
            opcode: header[0],
            status: u16::from_be_bytes([header[5], header[6]]),
            extras,
            key,
            value,
        })
    }

    async fn read_raw_line(&mut self) -> Result<String> {
        let mut line = Vec::new();
        let mut limited = (&mut self.stream).take(MAX_LINE_BYTES as u64);
        timed(self.timeout, limited.read_until(b'\n', &mut line)).await?;
        self.spend(line.len())?;
        let Some(line) = line.strip_suffix(b"\n") else {
            return Err(if line.len() >= MAX_LINE_BYTES {
                Error::Protocol("line too long".to_owned())
            } else {
                Error::Disconnected
            });
        };
        Ok(lossy(line.strip_suffix(b"\r").unwrap_or(line)))
    }

    /// Reads a text line, turning error lines into `Err`.
    async fn read_line(&mut self) -> Result<String> {
        let line = self.read_raw_line().await?;
        if line.starts_with("CLIENT_ERROR unauthenticated") {
            return Err(Error::AuthenticationRequired);
        }
        if let Some(detail) = line.strip_prefix("SERVER_ERROR ") {
            return Err(Error::Server(detail.to_owned()));
        }
        // After these the server may parse a value as commands, so the connection is dropped.
        if line == "ERROR" || line.starts_with("CLIENT_ERROR") {
            return Err(Error::Protocol(line));
        }
        Ok(line)
    }

    async fn read_bytes(&mut self, length: usize) -> Result<Vec<u8>> {
        self.spend(length)?;
        // Grows as data arrives instead of trusting the announced length.
        let mut bytes = Vec::with_capacity(length.min(IO_CHUNK_BYTES));
        while bytes.len() < length {
            let mut limited = (&mut self.stream).take((length - bytes.len()) as u64);
            if timed(self.timeout, limited.read_buf(&mut bytes)).await? == 0 {
                return Err(Error::Disconnected);
            }
        }
        Ok(bytes)
    }

    fn spend(&mut self, bytes: usize) -> Result<()> {
        self.budget = self
            .budget
            .checked_sub(bytes)
            .ok_or_else(|| Error::Protocol("response too large".to_owned()))?;
        Ok(())
    }
}

async fn timed<T>(limit: Duration, operation: impl Future<Output = io::Result<T>>) -> Result<T> {
    match timeout(limit, operation).await {
        Ok(result) => Ok(result?),
        Err(_) => Err(Error::Timeout),
    }
}

fn request(opcode: u8, key: &[u8], extras: &[u8], value: &[u8]) -> Vec<u8> {
    // Lengths fit: keys and values are validated, extras have at most 8 bytes.
    let body_length = (extras.len() + key.len() + value.len()) as u32;
    let mut packet = Vec::with_capacity(24 + body_length as usize);
    packet.extend([0x80, opcode]);
    packet.extend((key.len() as u16).to_be_bytes());
    packet.extend([extras.len() as u8, 0, 0, 0]);
    packet.extend(body_length.to_be_bytes());
    packet.extend([0; 12]); // opaque and CAS
    packet.extend_from_slice(extras);
    packet.extend_from_slice(key);
    packet.extend_from_slice(value);
    packet
}

pub fn is_valid_key(key: &str) -> bool {
    validate_key(key).is_ok()
}

/// Also what stops a key from injecting extra commands in the text protocol.
fn validate_key(key: &str) -> Result<()> {
    if key.is_empty() || key.len() > MAX_KEY_BYTES {
        return Err(Error::InvalidInput("the key must have 1 to 250 bytes"));
    }
    if key.bytes().any(|byte| byte <= b' ' || byte == 0x7f) {
        return Err(Error::InvalidInput(
            "the key cannot contain spaces or control characters",
        ));
    }
    Ok(())
}

fn expiration(ttl_seconds: u32) -> u32 {
    if ttl_seconds <= MAX_RELATIVE_TTL_SECONDS {
        return ttl_seconds;
    }
    let now = std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs();
    // The server reads the expiration as a signed 32-bit number.
    (now + u64::from(ttl_seconds)).min(i32::MAX as u64) as u32
}

enum Metadump {
    Keys(Vec<KeyInfo>),
    /// Another client is using the crawler.
    Busy,
    Unavailable,
}

/// `key=<percent-encoded key> exp=<timestamp or -1> ...`
fn parse_metadump_line(line: &str) -> Option<KeyInfo> {
    let mut fields = line.split(' ');
    let key = fields.next()?.strip_prefix("key=")?;
    let expiration = fields.next()?.strip_prefix("exp=")?;
    Some(KeyInfo {
        key: percent_decode(key),
        expiration: match expiration {
            "-1" => 0,
            timestamp => timestamp.parse().ok()?,
        },
    })
}

/// `ITEM <key> [<size> b; <expiration> s]`
fn parse_cachedump_line(line: &str) -> Option<KeyInfo> {
    let (key, info) = line.strip_prefix("ITEM ")?.split_once(" [")?;
    let (_, expiration) = info.strip_suffix(" s]")?.split_once(" b; ")?;
    Some(KeyInfo {
        key: key.to_owned(),
        expiration: expiration.parse().ok()?,
    })
}

fn percent_decode(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let [first, tail @ ..] = rest {
        let escaped = (*first == b'%')
            .then(|| std::str::from_utf8(tail.get(..2)?).ok())
            .flatten()
            .and_then(|digits| u8::from_str_radix(digits, 16).ok());
        bytes.push(escaped.unwrap_or(*first));
        rest = if escaped.is_some() { &tail[2..] } else { tail };
    }
    lossy(&bytes)
}

fn lossy(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

fn unexpected_line(line: &str) -> Error {
    Error::Protocol(line.chars().take(200).collect())
}

fn unexpected_opcode(opcode: u8) -> Error {
    Error::Protocol(format!("unexpected opcode {opcode:#04x}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(key: &str, expiration: u64) -> Option<KeyInfo> {
        Some(KeyInfo {
            key: key.to_owned(),
            expiration,
        })
    }

    #[test]
    fn parses_listed_keys() {
        for (line, expected) in [
            (
                "key=a%3Db%25 exp=-1 la=1 cas=2 fetch=no cls=1 size=70",
                info("a=b%", 0),
            ),
            ("key=%C3%A7 exp=1797900089 la=1", info("ç", 1797900089)),
            ("key=100% exp=5", info("100%", 5)),
            ("key=a", None),
            ("END", None),
        ] {
            assert_eq!(parse_metadump_line(line), expected, "{line}");
        }
        assert_eq!(parse_cachedump_line("ITEM k [5 b; 9 s]"), info("k", 9));
        assert_eq!(parse_cachedump_line("ITEM k [5 b]"), None);
    }
}
