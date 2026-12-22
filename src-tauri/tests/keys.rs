//! Runs against real servers: requires Docker.

mod common;

use common::{connect, plain_server, sasl_server};
use memgui_lib::{
    connections::Connections,
    keys::{self, KeyPayload},
    memcached::Value,
};
use serde_json::json;

async fn open(port: u16, sasl: bool) -> (Connections, String) {
    let connections = Connections::default();
    let mut input = json!({ "host": "127.0.0.1", "port": port, "connectionTimeout": 5 });
    if sasl {
        input["authentication"] = json!({ "username": "user", "password": "pass" });
    }
    let created = connections
        .create(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    let id = created["connectionId"].as_str().unwrap().to_owned();
    (connections, id)
}

fn names(listed: &[KeyPayload]) -> Vec<&str> {
    listed.iter().map(|item| item.key.as_str()).collect()
}

async fn exercise(connections: &Connections, id: &str) {
    let query = async |query: &str| keys::list(connections, id, query, None).await.unwrap();
    assert!(query("limit 10").await.is_empty());

    for (key, value) in [("b", "10"), ("a", "9"), ("c", "olá"), ("d", "{\"x\":1}")] {
        keys::set(connections, id, key, value.to_owned(), 0)
            .await
            .unwrap();
    }
    assert_eq!(keys::count(connections, id).await.unwrap(), 4);

    let all = query("order by key limit 10").await;
    assert_eq!(names(&all), ["a", "b", "c", "d"]);
    assert_eq!((all[2].value.as_str(), all[2].size), ("olá", 4));
    for (text, expected) in [
        ("order by key desc limit 2", vec!["d", "c"]),
        ("limit 2 offset 1", vec!["b", "c"]),
        ("limit 2 offset 9", vec![]),
        ("value > 1 order by value desc limit 9", vec!["b", "a"]),
        ("order by value limit 2", vec!["b", "a"]),
        ("is json or key = a limit 9", vec!["a", "d"]),
        ("not key in (a, b) limit 1", vec!["c"]),
    ] {
        assert_eq!(names(&query(text).await), expected, "{text}");
    }

    let error = async |query: &str| keys::list(connections, id, query, None).await.unwrap_err();
    assert_eq!(error("key >").await.code, "invalid_query");
    assert_eq!(error("key = a").await.code, "invalid_input");
    assert_eq!(
        keys::list(connections, id, "", Some(3))
            .await
            .unwrap()
            .len(),
        3
    );

    assert_eq!(keys::get(connections, id, "a").await.unwrap(), "9");
    keys::delete(connections, id, "a").await.unwrap();
    let error = keys::get(connections, id, "a").await.unwrap_err();
    assert_eq!(error.code, "key_not_found");
    assert_eq!(names(&query("limit 9").await), ["b", "c", "d"]);
    assert_eq!(keys::count(connections, id).await.unwrap(), 3);
}

#[tokio::test]
async fn manages_keys_without_authentication() {
    let server = plain_server().await;
    let (connections, id) = open(server.port, false).await;
    exercise(&connections, &id).await;

    let mut other = connect(server.port, None).await.unwrap();
    assert_eq!(
        other.list_keys().await.unwrap().len(),
        3,
        "no index is written"
    );

    keys::set(&connections, &id, "short", "x".to_owned(), 100)
        .await
        .unwrap();
    keys::set(&connections, &id, "long", "x".to_owned(), 5000)
        .await
        .unwrap();
    let query = "ttl > 0 order by ttl desc limit 9";
    let listed = keys::list(&connections, &id, query, None).await.unwrap();
    assert_eq!(names(&listed), ["long", "short"]);
    assert!((95..=100).contains(&listed[1].time_until_expiration));

    // Editing keeps the marker other applications rely on, unless the old value was binary.
    let store = async |other: &mut memgui_lib::memcached::Client, data: &[u8]| {
        let value = Value {
            data: data.to_vec(),
            flags: 2,
        };
        other.set("marked", &value, 0).await.unwrap();
        keys::set(&connections, &id, "marked", "{}".to_owned(), 0)
            .await
            .unwrap();
        other.get("marked").await.unwrap().unwrap().flags
    };
    assert_eq!(store(&mut other, b"{\"a\":1}").await, 2);
    assert_eq!(store(&mut other, b"\xff\xfe").await, 0);

    // An index left by another version of the app stays out of the way.
    for (key, data) in [
        ("__MEM_INDEXES__", "[\"__MEM_INDEX_01__\"]"),
        ("__MEM_INDEX_01__", "[]"),
    ] {
        let value = Value {
            data: data.into(),
            flags: 0,
        };
        other.set(key, &value, 0).await.unwrap();
    }
    let visible = keys::list(&connections, &id, "limit 99", None)
        .await
        .unwrap()
        .len();
    assert_eq!(
        keys::count(&connections, &id).await.unwrap(),
        visible as u64
    );

    keys::flush(&connections, &id).await.unwrap();
    assert!(
        keys::list(&connections, &id, "limit 9", None)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn manages_keys_with_sasl() {
    let server = sasl_server().await;
    let (connections, id) = open(server.port, true).await;
    exercise(&connections, &id).await;

    // A key created elsewhere is only listed after being found by name.
    let mut other = connect(server.port, Some(("user", "pass"))).await.unwrap();
    let value = |data: &str| Value {
        data: data.into(),
        flags: 0,
    };
    other.set("alien", &value("x"), 0).await.unwrap();
    let list = async || {
        keys::list(&connections, &id, "limit 99", None)
            .await
            .unwrap()
    };
    assert_eq!(names(&list().await), ["b", "c", "d"]);
    keys::get(&connections, &id, "alien").await.unwrap();
    assert_eq!(names(&list().await), ["alien", "b", "c", "d"]);

    // The format is shared with the Electron version.
    let index = other.get("__MEM_INDEXES__").await.unwrap().unwrap();
    assert_eq!(index.data, br#"["__MEM_INDEX_01__"]"#);
    let shard = other.get("__MEM_INDEX_01__").await.unwrap().unwrap();
    assert_eq!(shard.data, br#"["alien","b","c","d"]"#);
    let shards = r#"["__MEM_INDEX_01__","__MEM_INDEX_02__","other",7]"#;
    other
        .set("__MEM_INDEXES__", &value(shards), 0)
        .await
        .unwrap();
    let second = r#"["extra","a b","__MEM_INDEXES__"]"#;
    other
        .set("__MEM_INDEX_02__", &value(second), 0)
        .await
        .unwrap();
    other.set("extra", &value("x"), 0).await.unwrap();
    assert_eq!(names(&list().await), ["alien", "b", "c", "d", "extra"]);

    // Writing merges the shards back and removes the one left over.
    keys::delete(&connections, &id, "b").await.unwrap();
    assert_eq!(names(&list().await), ["alien", "c", "d", "extra"]);
    assert_eq!(other.get("__MEM_INDEX_02__").await.unwrap(), None);

    keys::flush(&connections, &id).await.unwrap();
    assert!(list().await.is_empty());
}

#[tokio::test]
async fn exports_and_imports() {
    for sasl in [false, true] {
        let server = if sasl {
            sasl_server().await
        } else {
            plain_server().await
        };
        let (connections, id) = open(server.port, sasl).await;
        let import = async |items: serde_json::Value| {
            let items = serde_json::from_value(items).unwrap();
            keys::import(&connections, &id, items).await.unwrap()
        };

        let too_large = "x".repeat(2 * 1024 * 1024);
        let forty_days = 40 * 24 * 60 * 60;
        let stored = import(json!([
            { "key": " a ", "value": "olá" },
            { "key": "large", "value": too_large },
            { "key": "has space", "value": "1" },
            { "key": "__MEM_INDEXES__", "value": "[]" },
            { "key": "b", "value": "", "timeUntilExpiration": -5.5 },
            { "key": "c", "value": "3", "timeUntilExpiration": forty_days },
        ]))
        .await;
        assert_eq!(stored, ["a", "b", "c"]);
        keys::index(&connections, &id, stored).await.unwrap();

        let credentials = sasl.then_some(("user", "pass"));
        let mut client = connect(server.port, credentials).await.unwrap();
        let binary = Value {
            data: vec![0xff, 0xfe],
            flags: 0,
        };
        client.set("binary", &binary, 0).await.unwrap();
        keys::index(&connections, &id, vec!["binary".to_owned()])
            .await
            .unwrap();

        let select = async |query: &str| keys::select(&connections, &id, query).await.unwrap();
        let selected = select("").await;
        let names: Vec<&str> = selected.iter().map(|item| item.key.as_str()).collect();
        assert_eq!(names, ["a", "b", "binary", "c"]);
        if !sasl {
            let left = selected[3].time_until_expiration;
            // The clock of the server can be one second behind.
            assert!((forty_days - 5..=forty_days + 1).contains(&left), "{left}");
        }
        assert_eq!(select("key != a").await.len(), 3);
        assert_eq!(select("value = 3").await[0].key, "c");
        assert_eq!(select("limit 1 offset 1").await[0].key, "b");

        let read = keys::read(&connections, &id, &selected).await.unwrap();
        let values: Vec<_> = read.iter().map(|item| (&*item.key, &*item.value)).collect();
        assert_eq!(values, [("a", "olá"), ("b", ""), ("c", "3")]);
    }
}
