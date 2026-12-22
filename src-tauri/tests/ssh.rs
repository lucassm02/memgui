//! Memcached that only an SSH server can reach. Needs Docker.

mod common;

use std::{io::Write, process::Stdio, time::Duration};

use common::{Server, docker};
use memgui_lib::{connections::Connections, keys};
use serde_json::{Value, json};

const IMAGE: &str = "memgui-test-ssh";
const DOCKERFILE: &str = r#"
FROM alpine:3.22
RUN apk add --no-cache openssh memcached && ssh-keygen -A \
 && adduser -D tester && echo tester:pass | chpasswd && mkdir /home/tester/.ssh \
 && ssh-keygen -q -t ed25519 -N '' -f /keys-ed25519 \
 && ssh-keygen -q -t ecdsa -N '' -f /keys-ecdsa \
 && ssh-keygen -q -t rsa -N '' -f /keys-rsa \
 && ssh-keygen -q -t rsa -m PEM -N '' -f /keys-rsa-pem \
 && ssh-keygen -q -t ed25519 -N 'secret' -f /keys-locked \
 && cat /keys-*.pub > /home/tester/.ssh/authorized_keys \
 && sed -i 's/^AllowTcpForwarding.*/AllowTcpForwarding yes/' /etc/ssh/sshd_config
CMD memcached -u nobody -l 127.0.0.1 -d && exec /usr/sbin/sshd -D -e
"#;

fn ssh_server() -> Server {
    let mut build = std::process::Command::new("docker")
        .args(["build", "-q", "-t", IMAGE, "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .expect("Docker is required");
    let mut stdin = build.stdin.take().unwrap();
    stdin.write_all(DOCKERFILE.as_bytes()).unwrap();
    drop(stdin);
    assert!(build.wait().unwrap().success());

    let container = docker(&["run", "-d", "--rm", "-p", "127.0.0.1::22", IMAGE]);
    let mut server = Server { container, port: 0 };
    let address = docker(&["port", &server.container, "22/tcp"]);
    server.port = address.rsplit(':').next().unwrap().parse().unwrap();
    server
}

fn sessions(server: &Server) -> usize {
    let processes = docker(&["exec", &server.container, "ps", "-o", "args"]);
    let is_session = |line: &&str| line.starts_with("sshd") && line.contains("tester");
    processes.lines().filter(is_session).count()
}

#[tokio::test]
async fn connects_through_ssh() {
    let server = ssh_server();
    let connections = Connections::default();
    let connect = async |ssh: Value| {
        let mut connection = json!({
            "host": "127.0.0.1",
            "port": 11211,
            "connectionTimeout": 5,
            "ssh": { "host": "127.0.0.1", "port": server.port, "username": "tester" },
        });
        let fields = connection["ssh"].as_object_mut().unwrap();
        fields.extend(ssh.as_object().unwrap().clone());
        connections
            .create(serde_json::from_value(connection).unwrap())
            .await
    };

    let mut attempts = 0;
    let error = loop {
        let error = connect(json!({ "password": "pass" })).await.unwrap_err();
        attempts += 1;
        // The server may still be starting.
        if error.host_key.is_some() || attempts == 50 {
            break error;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    assert_eq!(error.code, "SSH_HOST_KEY_UNVERIFIED");
    let fingerprint = error.host_key.unwrap().fingerprint;
    let real = "ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub";
    let real = docker(&["exec", &server.container, "sh", "-c", real]);
    assert!(real.contains(fingerprint.trim_end_matches('=')), "{real}");

    let other = "SHA256:AAAA";
    let error = connect(json!({ "password": "pass", "hostKeyFingerprint": other }))
        .await
        .unwrap_err();
    assert_eq!(error.code, "SSH_HOST_KEY_MISMATCH");
    let error = serde_json::to_value(error).unwrap();
    assert_eq!(error["fingerprint"], fingerprint.as_str());
    assert_eq!(error["expectedFingerprint"], other);

    let error = connect(json!({ "password": "wrong", "hostKeyFingerprint": fingerprint }))
        .await
        .unwrap_err();
    assert_eq!(error.code, "ssh_authentication_failed");

    for name in ["ed25519", "ecdsa", "rsa", "rsa-pem"] {
        let key = docker(&["exec", &server.container, "cat", &format!("/keys-{name}")]);
        let ssh = json!({ "privateKey": key, "hostKeyFingerprint": fingerprint });
        let created = connect(ssh).await;
        let id =
            created.unwrap_or_else(|error| panic!("{name}: {error:?}"))["connectionId"].clone();
        connections.delete(id.as_str().unwrap()).unwrap();
    }
    let key = docker(&["exec", &server.container, "cat", "/keys-locked"]);
    let error = connect(json!({ "privateKey": key, "hostKeyFingerprint": fingerprint }))
        .await
        .unwrap_err();
    assert_eq!(error.code, "invalid_input");

    let created = connect(json!({ "password": "pass", "hostKeyFingerprint": fingerprint }))
        .await
        .unwrap();
    let id = created["connectionId"].as_str().unwrap();
    // More than the window of an SSH channel.
    let large = "x".repeat(900_000);
    for n in 0..4 {
        let key = format!("large{n}");
        keys::set(&connections, id, &key, large.clone(), 0)
            .await
            .unwrap();
        assert_eq!(keys::get(&connections, id, &key).await.unwrap(), large);
    }
    assert_eq!(
        keys::list(&connections, id, "", Some(10))
            .await
            .unwrap()
            .len(),
        4
    );

    // A lost tunnel is reopened by the command after the one that notices it.
    docker(&["exec", &server.container, "pkill", "-u", "tester"]);
    let _ = keys::count(&connections, id).await;
    assert_eq!(keys::count(&connections, id).await.unwrap(), 4);

    connections.delete(id).unwrap();
    for _ in 0..50 {
        if sessions(&server) == 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the SSH session is still open");
}
