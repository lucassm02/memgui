// Each test binary uses only part of this.
#![allow(dead_code)]

use std::{process::Command, time::Duration};

use memgui_lib::memcached::{Client, Config, Credentials, Error};

pub struct Server {
    pub container: String,
    pub port: u16,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = Command::new("docker")
            .args(["rm", "-f", &self.container])
            .output();
    }
}

pub fn docker(args: &[&str]) -> String {
    let output = Command::new("docker")
        .args(args)
        .output()
        .expect("Docker is required");
    assert!(output.status.success(), "docker {args:?}: {output:?}");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

pub async fn start(script: &str) -> Server {
    let container = docker(&[
        "run",
        "-d",
        "--rm",
        "--hostname",
        "mc",
        "-p",
        "127.0.0.1::11211",
        "memcached:1.6",
        "sh",
        "-c",
        script,
    ]);
    let mut server = Server { container, port: 0 };
    let address = docker(&["port", &server.container, "11211/tcp"]);
    server.port = address.rsplit(':').next().unwrap().parse().unwrap();
    // Docker accepts connections before memcached does, so wait for a real answer.
    for _ in 0..50 {
        match connect(server.port, None).await {
            Ok(_) => return server,
            // A SASL server closes the probe, exactly like one that is not up yet.
            Err(Error::AuthenticationRequired) if script.contains("-S") => {
                match connect(server.port, Some(("user", "pass"))).await {
                    Ok(_) => return server,
                    Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                }
            }
            Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
        }
    }
    panic!(
        "server did not start: {}",
        docker(&["logs", &server.container])
    );
}

pub async fn plain_server() -> Server {
    start("exec memcached").await
}

pub async fn sasl_server() -> Server {
    start(
        "mkdir /tmp/sasl && echo 'mech_list: plain' > /tmp/sasl/memcached.conf \
         && echo 'user@mc:pass' > /tmp/sasl/pwdb && export SASL_CONF_PATH=/tmp/sasl \
         MEMCACHED_SASL_PWDB=/tmp/sasl/pwdb && exec memcached -S",
    )
    .await
}

pub async fn connect(port: u16, credentials: Option<(&str, &str)>) -> Result<Client, Error> {
    Client::connect(&Config {
        host: "127.0.0.1".to_owned(),
        port,
        timeout: Duration::from_secs(2),
        credentials: credentials.map(|(username, password)| Credentials {
            username: username.to_owned(),
            password: password.to_owned(),
        }),
    })
    .await
}
