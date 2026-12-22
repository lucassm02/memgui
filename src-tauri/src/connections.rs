//! Open connections, addressed by the id handed to the UI.

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio::sync::OwnedMutexGuard;
use uuid::Uuid;

use crate::{
    memcached::{self, Client, Config, Credentials},
    ssh::{self, HostKey, Tunnel},
};

/// `code` is stable, for the UI to act on; `message` is for people.
#[derive(Debug, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
    /// Set when the user has to decide whether to trust an SSH server.
    #[serde(flatten)]
    pub host_key: Option<Box<HostKey>>,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            host_key: None,
        }
    }

    pub fn invalid(message: &str) -> Self {
        Self::new("invalid_input", message)
    }

    fn not_found() -> Self {
        Self::new("connection_not_found", "connection not found")
    }
}

impl From<memcached::Error> for Error {
    fn from(error: memcached::Error) -> Self {
        use memcached::Error::*;
        let code = match error {
            InvalidInput(_) => "invalid_input",
            AuthenticationFailed => "authentication_failed",
            AuthenticationRequired => "authentication_required",
            SaslNotSupported => "sasl_not_supported",
            Timeout => "timeout",
            Disconnected | Io(_) => "connection_lost",
            Unsupported(_) => "unsupported",
            Server(_) | Protocol(_) => "server_error",
        };
        Self::new(code, error.to_string())
    }
}

// No `Debug` on purpose: it carries the password.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewConnection {
    pub host: String,
    pub port: u16,
    /// In seconds.
    pub connection_timeout: u64,
    pub authentication: Option<Authentication>,
    pub ssh: Option<ssh::Config>,
}

#[derive(Deserialize)]
pub struct Authentication {
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
}

impl NewConnection {
    fn into_target(self) -> Result<Target> {
        let host = self.host.trim();
        if host.is_empty() {
            return Err(Error::invalid("the host cannot be empty"));
        }
        if self.port == 0 {
            return Err(Error::invalid("the port must be between 1 and 65535"));
        }
        if !(1..=3600).contains(&self.connection_timeout) {
            return Err(Error::invalid("the timeout must be 1 to 3600 seconds"));
        }
        let credentials = match self.authentication {
            None => None,
            Some(Authentication { username, password }) => {
                let username = username.trim().to_owned();
                if username.is_empty() || password.is_empty() {
                    return Err(Error::invalid("the username and password are required"));
                }
                Some(Credentials { username, password })
            }
        };
        let mut host = host.to_owned();
        let ssh = match self.ssh {
            None => None,
            Some(mut ssh) => {
                ssh.normalize()?;
                // Connections saved by old versions only have the host of the SSH server.
                if ssh.host.is_empty() {
                    ssh.host = std::mem::replace(&mut host, "127.0.0.1".to_owned());
                }
                Some(ssh)
            }
        };
        let config = Config {
            host,
            port: self.port,
            timeout: Duration::from_secs(self.connection_timeout),
            credentials,
        };
        Ok(Target { config, ssh })
    }
}

struct Target {
    config: Config,
    ssh: Option<ssh::Config>,
}

impl Target {
    /// Reuses the tunnel while it works, since opening one is slow.
    async fn connect(&self, tunnel: &mut Option<Tunnel>) -> Result<Client> {
        let Config {
            host,
            port,
            timeout,
            ..
        } = &self.config;
        let Some(ssh) = &self.ssh else {
            return Ok(Client::connect(&self.config).await?);
        };
        let reused = match tunnel {
            Some(tunnel) => tunnel.open_stream(host, *port, *timeout).await.ok(),
            None => None,
        };
        let stream = match reused {
            Some(stream) => stream,
            None => {
                let new = Tunnel::open(ssh, *timeout).await?;
                let stream = new.open_stream(host, *port, *timeout).await?;
                *tunnel = Some(new);
                stream
            }
        };
        Ok(Client::connect_over(stream, &self.config).await?)
    }
}

pub struct Connection {
    target: Target,
    tunnel: Option<Tunnel>,
    pub client: Client,
    last_used: Instant,
}

impl Connection {
    pub fn uses_sasl(&self) -> bool {
        self.target.config.credentials.is_some()
    }
}

#[derive(Default)]
pub struct Connections(Mutex<HashMap<String, Arc<tokio::sync::Mutex<Connection>>>>);

impl Connections {
    pub async fn create(&self, connection: NewConnection) -> Result<Value> {
        let target = connection.into_target()?;
        let mut tunnel = None;
        let client = target.connect(&mut tunnel).await?;
        let id = Uuid::new_v4().to_string();
        let created = json!({
            "status": "connected",
            "connectionId": id,
            "host": target.config.host,
            "port": target.config.port,
        });
        let connection = Connection {
            target,
            tunnel,
            client,
            last_used: Instant::now(),
        };
        let connection = Arc::new(tokio::sync::Mutex::new(connection));
        self.0.lock().unwrap().insert(id, connection);
        Ok(created)
    }

    /// Locks a connection, reopening it if it was lost or idle for longer than the timeout.
    pub async fn get(&self, id: &str) -> Result<OwnedMutexGuard<Connection>> {
        let connection = self.0.lock().unwrap().get(id).cloned();
        let connection = connection.ok_or_else(Error::not_found)?;
        let mut connection = connection.lock_owned().await;
        let is_idle = connection.last_used.elapsed() > connection.target.config.timeout;
        if is_idle || !connection.client.is_connected() {
            let Connection { target, tunnel, .. } = &mut *connection;
            connection.client = target.connect(tunnel).await?;
        }
        connection.last_used = Instant::now();
        Ok(connection)
    }

    pub async fn status(&self, id: &str) -> Result<Value> {
        let mut connection = self.get(id).await?;
        let stats = connection.client.stats().await?;
        let slabs = connection.client.stats_slabs().await?;
        Ok(json!({
            "status": "connected",
            "connectionId": id,
            "host": connection.target.config.host,
            "port": connection.target.config.port,
            "serverInfo": server_info(stats, slabs),
        }))
    }

    pub fn delete(&self, id: &str) -> Result<Value> {
        let removed = self.0.lock().unwrap().remove(id);
        removed.ok_or_else(Error::not_found)?;
        Ok(json!({ "status": "disconnected", "connectionId": id }))
    }
}

/// Merges the general stats with `stats slabs`, whose `<slab id>:<name>` entries become
/// one object per slab.
fn server_info(
    stats: BTreeMap<String, String>,
    slab_stats: BTreeMap<String, String>,
) -> Map<String, Value> {
    let mut info: Map<String, Value> = stats
        .into_iter()
        .map(|(name, value)| (name, value.into()))
        .collect();
    let mut slabs: BTreeMap<u32, Map<String, Value>> = BTreeMap::new();
    for (name, value) in slab_stats {
        let slab = name
            .split_once(':')
            .and_then(|(id, name)| Some((id.parse().ok()?, name.to_owned())));
        match slab {
            Some((id, name)) => slabs.entry(id).or_default().insert(name, value.into()),
            None => info.insert(name, value.into()),
        };
    }
    let slabs = slabs.into_iter().map(|(id, mut slab)| {
        slab.insert("id".to_owned(), id.to_string().into());
        Value::Object(slab)
    });
    info.insert("slabs".to_owned(), slabs.collect());
    info
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_connection(changes: Value) -> Result<Target> {
        let mut input = json!({ "host": " localhost ", "port": 11211, "connectionTimeout": 5 });
        input
            .as_object_mut()
            .unwrap()
            .extend(changes.as_object().unwrap().clone());
        serde_json::from_value::<NewConnection>(input)
            .unwrap()
            .into_target()
    }

    #[test]
    fn validates_new_connections() {
        let target = new_connection(json!({})).ok().unwrap();
        assert_eq!(target.config.host, "localhost");
        assert!(target.ssh.is_none());

        let ssh = json!({ "ssh": { "port": 22, "username": "u", "password": "p" } });
        let target = new_connection(ssh).ok().unwrap();
        assert_eq!(target.config.host, "127.0.0.1");
        assert_eq!(target.ssh.unwrap().host, "localhost");
        for (changes, code) in [
            (json!({ "host": " " }), "invalid_input"),
            (json!({ "port": 0 }), "invalid_input"),
            (json!({ "connectionTimeout": 0 }), "invalid_input"),
            (
                json!({ "authentication": { "username": "user" } }),
                "invalid_input",
            ),
            (
                json!({ "ssh": { "port": 22, "username": "u" } }),
                "invalid_input",
            ),
        ] {
            let error = new_connection(changes.clone()).err().unwrap();
            assert_eq!(error.code, code, "{changes}");
        }
    }

    #[test]
    fn groups_slabs_in_numeric_order() {
        let map = |entries: &[(&str, &str)]| {
            entries
                .iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect()
        };
        let info = server_info(
            map(&[("uptime", "7")]),
            map(&[
                ("10:used_chunks", "1"),
                ("2:used_chunks", "3"),
                ("active_slabs", "2"),
            ]),
        );
        assert_eq!(
            Value::Object(info),
            json!({
                "uptime": "7",
                "active_slabs": "2",
                "slabs": [{ "id": "2", "used_chunks": "3" }, { "id": "10", "used_chunks": "1" }],
            })
        );
    }
}
