//! Runs against real servers: requires Docker.

mod common;

use std::time::Duration;

use common::{docker, plain_server, sasl_server};
use memgui_lib::connections::Connections;
use serde_json::{Value, json};

async fn create(connections: &Connections, input: Value) -> Result<String, &'static str> {
    let created = connections
        .create(serde_json::from_value(input).unwrap())
        .await
        .map_err(|error| error.code)?;
    Ok(created["connectionId"].as_str().unwrap().to_owned())
}

fn input(port: u16, password: Option<&str>) -> Value {
    json!({
        "host": "127.0.0.1",
        "port": port,
        "connectionTimeout": 1,
        "authentication": password.map(|password| json!({
            "username": "user",
            "password": password,
        })),
    })
}

#[tokio::test]
async fn reports_status_with_sasl() {
    let server = sasl_server().await;
    let connections = Connections::default();
    let id = create(&connections, input(server.port, Some("pass")))
        .await
        .unwrap();

    let status = connections.status(&id).await.unwrap();
    assert_eq!(status["port"], server.port);
    assert!(status["serverInfo"]["uptime"].is_string(), "{status}");
    assert!(status["serverInfo"]["slabs"].is_array(), "{status}");

    let wrong = create(&connections, input(server.port, Some("wrong"))).await;
    assert_eq!(wrong, Err("authentication_failed"));
    let missing = create(&connections, input(server.port, None)).await;
    assert_eq!(missing, Err("authentication_required"));

    connections.delete(&id).unwrap();
    let error = connections.status(&id).await.unwrap_err();
    assert_eq!(error.code, "connection_not_found");
}

#[tokio::test]
async fn reconnects() {
    let server = plain_server().await;
    let connections = Connections::default();
    let id = create(&connections, input(server.port, None))
        .await
        .unwrap();
    let total = async || {
        let status = connections.status(&id).await.unwrap();
        let total = status["serverInfo"]["total_connections"].as_str().unwrap();
        total.parse::<u32>().unwrap()
    };

    let before = total().await;
    assert_eq!(total().await, before, "the connection should be reused");
    tokio::time::sleep(Duration::from_millis(1100)).await;
    assert_eq!(total().await, before + 1, "an idle connection is replaced");

    // While the server is unreachable commands fail; afterwards the same id works again.
    docker(&["pause", &server.container]);
    assert_eq!(connections.status(&id).await.unwrap_err().code, "timeout");
    docker(&["unpause", &server.container]);
    connections.status(&id).await.unwrap();
}
