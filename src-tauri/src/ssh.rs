//! SSH tunnel to a Memcached server.
//!
//! The Memcached client talks straight to an SSH channel. No local port is opened, so other
//! programs on this computer cannot use the tunnel.

use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use russh::{
    client::{self, Handle, Handler},
    keys::{HashAlg, PrivateKeyWithHashAlg, decode_secret_key},
};
use serde::{Deserialize, Serialize};
use tokio::time::timeout;

use crate::{
    connections::{Error, Result},
    memcached::Stream,
};

// No `Debug` on purpose: it carries the password and the private key.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    #[serde(default)]
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub private_key: String,
    /// `SHA256:<base64>` of the key the user trusts, empty before the first connection.
    #[serde(default)]
    pub host_key_fingerprint: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKey {
    pub fingerprint: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub expected_fingerprint: String,
}

impl Config {
    pub fn normalize(&mut self) -> Result<()> {
        for field in [
            &mut self.host,
            &mut self.username,
            &mut self.host_key_fingerprint,
        ] {
            *field = field.trim().to_owned();
        }
        // Keys pasted from JSON or environment variables have escaped line breaks.
        self.private_key = self.private_key.trim().replace("\\n", "\n");
        if self.port == 0 {
            return Err(Error::invalid("the SSH port must be between 1 and 65535"));
        }
        if self.username.is_empty() {
            return Err(Error::invalid("the SSH username cannot be empty"));
        }
        if self.password.is_empty() && self.private_key.is_empty() {
            return Err(Error::invalid(
                "the SSH password or private key is required",
            ));
        }
        Ok(())
    }
}

pub struct Tunnel(Handle<KeyCheck>);

impl Tunnel {
    pub async fn open(config: &Config, limit: Duration) -> Result<Self> {
        timeout(limit, Self::handshake(config))
            .await
            .unwrap_or_else(|_| Err(timed_out()))
    }

    async fn handshake(config: &Config) -> Result<Self> {
        let expected = &config.host_key_fingerprint;
        let offered = Arc::new(OnceLock::new());
        let check = KeyCheck {
            expected: expected.clone(),
            offered: offered.clone(),
        };
        let options = Arc::new(client::Config {
            // Notices a dead server, and keeps firewalls from dropping an idle tunnel.
            keepalive_interval: Some(Duration::from_secs(30)),
            nodelay: true,
            ..Default::default()
        });
        let address = (config.host.as_str(), config.port);
        let mut session = match client::connect(options, address, check).await {
            Ok(session) => session,
            Err(error) => {
                return Err(match offered.get() {
                    Some(fingerprint) if fingerprint != expected => {
                        untrusted_key(fingerprint, expected)
                    }
                    _ => failed(error),
                });
            }
        };

        let user = config.username.as_str();
        if !config.private_key.is_empty() {
            let key = decode_secret_key(&config.private_key, None)
                .map_err(|_| Error::invalid("the SSH private key is invalid or has a password"))?;
            // `None` means the server did not say; every current one accepts SHA-2.
            let hash = match session.best_supported_rsa_hash().await.map_err(failed)? {
                Some(hash) => hash,
                None => Some(HashAlg::Sha512),
            };
            let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
            let result = session.authenticate_publickey(user, key).await;
            if result.map_err(failed)?.success() {
                return Ok(Self(session));
            }
        }
        if !config.password.is_empty() {
            let result = session.authenticate_password(user, &config.password).await;
            if result.map_err(failed)?.success() {
                return Ok(Self(session));
            }
        }
        Err(Error::new(
            "ssh_authentication_failed",
            "the SSH server refused the credentials",
        ))
    }

    /// `host` is resolved by the SSH server.
    pub async fn open_stream(
        &self,
        host: &str,
        port: u16,
        limit: Duration,
    ) -> Result<impl Stream + use<>> {
        let channel = self
            .0
            .channel_open_direct_tcpip(host, port.into(), "127.0.0.1", 0);
        let channel = timeout(limit, channel).await.map_err(|_| timed_out())?;
        Ok(channel.map_err(failed)?.into_stream())
    }
}

struct KeyCheck {
    expected: String,
    offered: Arc<OnceLock<String>>,
}

impl Handler for KeyCheck {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &russh::keys::PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        use russh::keys::PublicKeyOrCertificate::PublicKey;
        // Certificates are never requested.
        let PublicKey { key, .. } = key else {
            return Ok(false);
        };
        let digest = key.fingerprint(HashAlg::Sha256);
        // With padding, unlike `ssh-keygen`: it is how saved connections have it.
        let fingerprint = format!("SHA256:{}", STANDARD.encode(digest.as_bytes()));
        let trusted = fingerprint == self.expected;
        let _ = self.offered.set(fingerprint);
        Ok(trusted)
    }
}

fn untrusted_key(fingerprint: &str, expected: &str) -> Error {
    let (code, message) = if expected.is_empty() {
        (
            "SSH_HOST_KEY_UNVERIFIED",
            "SSH host key has not been trusted yet",
        )
    } else {
        (
            "SSH_HOST_KEY_MISMATCH",
            "SSH host key does not match trusted fingerprint",
        )
    };
    let mut error = Error::new(code, message);
    error.host_key = Some(Box::new(HostKey {
        fingerprint: fingerprint.to_owned(),
        expected_fingerprint: expected.to_owned(),
    }));
    error
}

fn failed(error: russh::Error) -> Error {
    Error::new("ssh_failed", format!("SSH error: {error}"))
}

fn timed_out() -> Error {
    Error::new("timeout", "the SSH server took too long to respond")
}
