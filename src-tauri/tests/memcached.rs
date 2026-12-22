//! Runs against real servers: requires Docker.

mod common;

use std::time::Duration;

use common::{connect, plain_server, sasl_server};
use memgui_lib::memcached::{Client, Error, Value};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

fn value(data: impl Into<Vec<u8>>, flags: u32) -> Value {
    Value {
        data: data.into(),
        flags,
    }
}

async fn exercise(client: &mut Client) {
    assert_eq!(client.get("missing").await.unwrap(), None);

    let large = vec![b'x'; 1024 * 1024 - 1024];
    for (key, stored) in [
        ("json", value(r#"{"a":1}"#, 2)),
        ("empty", value("", 0)),
        ("binary", value(b"\0\xff\r\nEND\r\n".to_vec(), u32::MAX)),
        ("chave-ção", value("olá", 0)),
        ("large", value(large, 0)),
    ] {
        client.set(key, &stored, 0).await.unwrap();
        assert_eq!(client.get(key).await.unwrap(), Some(stored), "{key}");
    }

    // More keys than fit in one request, with a missing one in the middle.
    let names: Vec<String> = (0..250).map(|index| format!("multi:{index}")).collect();
    for name in &names {
        client
            .set(name, &value(name.as_str(), 0), 60)
            .await
            .unwrap();
    }
    assert!(client.delete("multi:120").await.unwrap());
    assert!(!client.delete("multi:120").await.unwrap());
    let keys: Vec<&str> = names.iter().map(String::as_str).collect();
    let found = client.get_multi(&keys).await.unwrap();
    assert_eq!(found.len(), 249);
    assert!(
        found
            .iter()
            .all(|(key, value)| key.as_bytes() == value.data)
    );
    assert!(client.get_multi(&[]).await.unwrap().is_empty());

    // A TTL above 30 days must not be taken for a date in the past.
    client
        .set("ttl", &value("v", 0), 40 * 86_400)
        .await
        .unwrap();
    assert!(client.get("ttl").await.unwrap().is_some());
    client.set("short", &value("v", 0), 1).await.unwrap();
    tokio::time::sleep(Duration::from_millis(2100)).await;
    assert_eq!(client.get("short").await.unwrap(), None);

    // A refused value must not desynchronize the connection, but the server drops the old one.
    client.set("huge", &value("old", 0), 0).await.unwrap();
    let refused = client.set("huge", &value(vec![b'x'; 2 << 20], 0), 0).await;
    assert!(matches!(refused, Err(Error::Server(_))), "{refused:?}");
    assert_eq!(client.get("huge").await.unwrap(), None);
    assert!(client.get("json").await.unwrap().is_some());

    for key in ["", "a b", "a\r\nflush_all", &"k".repeat(251)] {
        let result = client.get(key).await;
        assert!(matches!(result, Err(Error::InvalidInput(_))), "{key:?}");
    }

    assert_eq!(
        client.stats().await.unwrap()["version"].split('.').count(),
        3
    );
    let slabs = client.stats_slabs().await.unwrap();
    assert!(slabs.keys().any(|name| name.ends_with(":used_chunks")));

    // Memcached itself rarely misses an item read at the instant of the flush; the next one
    // gets it.
    client.flush().await.unwrap();
    if client.get("json").await.unwrap().is_some() {
        client.flush().await.unwrap();
    }
    assert_eq!(client.get("json").await.unwrap(), None);
}

#[tokio::test]
async fn works_without_authentication() {
    let server = plain_server().await;
    let mut client = connect(server.port, None).await.unwrap();
    exercise(&mut client).await;

    client.set("dumped", &value("12345", 0), 600).await.unwrap();
    client.set("forever=ç", &value("1", 0), 0).await.unwrap();
    let mut listed = client.list_keys().await.unwrap();
    listed.sort_by(|a, b| a.key.cmp(&b.key));
    let keys: Vec<&str> = listed.iter().map(|info| info.key.as_str()).collect();
    assert_eq!(keys, ["dumped", "forever=ç"]);
    assert!(listed[0].expiration > 1_700_000_000);
    assert_eq!(listed[1].expiration, 0);

    let error = connect(server.port, Some(("user", "pass"))).await.err();
    assert!(matches!(error, Some(Error::SaslNotSupported)), "{error:?}");
}

#[tokio::test]
async fn works_with_sasl() {
    let server = sasl_server().await;
    let mut client = connect(server.port, Some(("user", "pass"))).await.unwrap();
    exercise(&mut client).await;

    let listed = client.list_keys().await;
    assert!(matches!(listed, Err(Error::Unsupported(_))), "{listed:?}");
    client.stats().await.unwrap();

    let error = connect(server.port, Some(("user", "wrong"))).await.err();
    assert!(
        matches!(error, Some(Error::AuthenticationFailed)),
        "{error:?}"
    );
    let error = connect(server.port, None).await.err();
    assert!(
        matches!(error, Some(Error::AuthenticationRequired)),
        "{error:?}"
    );
}

/// Answers the connection probe, then sends `reply` to the next command and, when it is
/// empty, stays silent.
async fn fake_server(reply: &'static [u8]) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut buffer = [0; 1024];
        assert!(socket.read(&mut buffer).await.unwrap() > 0);
        socket.write_all(b"END\r\n").await.unwrap();
        assert!(socket.read(&mut buffer).await.unwrap() > 0);
        socket.write_all(reply).await.unwrap();
        if reply.is_empty() {
            std::future::pending::<()>().await;
        }
    });
    port
}

#[tokio::test]
async fn discards_the_connection_after_a_broken_response() {
    type Check = fn(&Error) -> bool;
    let cases: [(&[u8], Check); 4] = [
        (b"", |error| matches!(error, Error::Timeout)),
        (b"VALUE k 0 10\r\nabc", |error| {
            matches!(error, Error::Disconnected)
        }),
        (b"VALUE k 0 99999999999\r\n", |error| {
            matches!(error, Error::Protocol(_))
        }),
        (b"ERROR\r\n", |error| matches!(error, Error::Protocol(_))),
    ];
    for (reply, expected) in cases {
        let mut client = connect(fake_server(reply).await, None).await.unwrap();
        let error = client.get("k").await.unwrap_err();
        assert!(expected(&error), "{reply:?}: {error:?}");
        assert!(matches!(client.get("k").await, Err(Error::Disconnected)));
    }
}

#[tokio::test]
async fn a_cancelled_command_discards_the_connection() {
    let mut client = connect(fake_server(b"").await, None).await.unwrap();
    let cancelled = tokio::time::timeout(Duration::from_millis(50), client.get("k")).await;
    assert!(cancelled.is_err());
    assert!(matches!(client.get("k").await, Err(Error::Disconnected)));
}

/// Tauri commands require `Send` futures.
#[tokio::test]
async fn futures_are_send() {
    let port = fake_server(b"END\r\n").await;
    let task = tokio::spawn(async move { connect(port, None).await?.get("k").await });
    assert_eq!(task.await.unwrap().unwrap(), None);
}

#[tokio::test]
async fn lists_keys_without_the_lru_crawler() {
    let server = common::start("exec memcached -o no_lru_crawler").await;
    let mut client = connect(server.port, None).await.unwrap();
    client.set("old", &value("v", 0), 0).await.unwrap();
    // The fallback only sees a key after the server moves it to the "cold" queue.
    for _ in 0..50 {
        let listed = client.list_keys().await.unwrap();
        if listed
            .iter()
            .any(|info| info.key == "old" && info.expiration == 0)
        {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the key was not listed");
}
