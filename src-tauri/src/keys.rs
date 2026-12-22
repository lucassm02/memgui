//! Keys of a server: listing with queries, reading and writing.
//!
//! With SASL the server cannot list its keys, so MemGUI keeps an index inside the server
//! itself: `__MEM_INDEXES__` holds a JSON array with the names of the shards, and each
//! `__MEM_INDEX_<n>__` shard holds a JSON array of keys. Other versions of the app read and
//! write it too, so the format must not change.

use std::{
    cmp::Ordering,
    collections::{BTreeSet, HashMap},
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};

use crate::{
    connections::{Connection, Connections, Error, Result},
    memcached::{Client, Value, is_valid_key},
    query::{Details, Field, Filter, Order, Query, parse_number},
};

const INDEX_KEY: &str = "__MEM_INDEXES__";
const SHARD_PREFIX: &str = "__MEM_INDEX_";
const INDEX_TTL_SECONDS: u32 = 24 * 60 * 60;
/// Well below the usual 1 MB limit, which also counts the key and the item header.
const MAX_SHARD_BYTES: usize = 512 * 1024;
const BATCH_KEYS: usize = 100;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeyPayload {
    pub key: String,
    /// Bytes that are not valid UTF-8 are replaced.
    pub value: String,
    /// In seconds, 0 when it never expires or is unknown.
    pub time_until_expiration: u64,
    /// In bytes.
    pub size: usize,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyTtl {
    pub key: String,
    pub time_until_expiration: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportItem {
    pub key: String,
    pub value: String,
    /// In seconds, from a file that anyone may have edited.
    pub time_until_expiration: Option<f64>,
}

/// `limit` applies when the query does not have one.
pub async fn list(
    connections: &Connections,
    id: &str,
    query: &str,
    limit: Option<usize>,
) -> Result<Vec<KeyPayload>> {
    let query = parse_query(query)?;
    let limit = match query.limit.or(limit) {
        Some(limit) if limit > 0 => limit,
        _ => return Err(Error::invalid("a limit is required")),
    };

    let mut connection = connections.get(id).await?;
    let (keys, ttls) = all_keys(&mut connection).await?;
    run_query(&mut connection.client, &query, limit, keys, ttls.as_ref()).await
}

/// Lists the keys to export, without their values.
pub async fn select(connections: &Connections, id: &str, query: &str) -> Result<Vec<KeyTtl>> {
    let query = parse_query(query)?;
    let mut connection = connections.get(id).await?;
    let (mut keys, ttls) = all_keys(&mut connection).await?;
    let only_keys = query.filter.as_ref().is_none_or(Filter::needs_only_key);
    if only_keys && query.limit.is_none() && query.offset.is_none() {
        if let Some(filter) = &query.filter {
            keys.retain(|key| filter.matches(key, None) == Some(true));
        }
        let ttl = |key: &String| ttls.as_ref().and_then(|ttls| ttls.get(key).copied());
        let with_ttl = |key| KeyTtl {
            time_until_expiration: ttl(&key).unwrap_or(0),
            key,
        };
        return Ok(keys.into_iter().map(with_ttl).collect());
    }
    // ponytail: holds the values of every match until the end; keep only keys if it matters.
    let limit = query.limit.unwrap_or(usize::MAX);
    let found = run_query(&mut connection.client, &query, limit, keys, ttls.as_ref()).await?;
    let without_value = |item: KeyPayload| KeyTtl {
        key: item.key,
        time_until_expiration: item.time_until_expiration,
    };
    Ok(found.into_iter().map(without_value).collect())
}

/// Reads a batch to export. Leaves out missing keys and values that are not text, which the
/// file could not represent.
pub async fn read(connections: &Connections, id: &str, keys: &[KeyTtl]) -> Result<Vec<KeyPayload>> {
    let mut connection = connections.get(id).await?;
    let names: Vec<&str> = keys.iter().map(|item| item.key.as_str()).collect();
    let found = connection.client.get_multi(&names).await?;
    let mut values: HashMap<String, Value> = found.into_iter().collect();
    let payload = |item: &KeyTtl| {
        let data = values.remove(&item.key)?.data;
        Some(KeyPayload {
            key: item.key.clone(),
            size: data.len(),
            value: String::from_utf8(data).ok()?,
            time_until_expiration: item.time_until_expiration,
        })
    };
    Ok(keys.iter().filter_map(payload).collect())
}

/// Returns the keys that were stored. Call `index` with them at the end.
pub async fn import(
    connections: &Connections,
    id: &str,
    items: Vec<ImportItem>,
) -> Result<Vec<String>> {
    let mut connection = connections.get(id).await?;
    let items: Vec<(String, Value, u32)> = items
        .into_iter()
        .map(|item| {
            let value = Value {
                data: item.value.into_bytes(),
                flags: 0,
            };
            let ttl = item.time_until_expiration.unwrap_or(0.0);
            (item.key.trim().to_owned(), value, ttl as u32)
        })
        .filter(|(key, ..)| is_valid_key(key) && !is_reserved(key))
        .collect();
    let batch: Vec<(&str, &Value, u32)> = items
        .iter()
        .map(|(key, value, ttl)| (key.as_str(), value, *ttl))
        .collect();
    let results = connection.client.set_multi(&batch).await?;
    let stored = items.into_iter().zip(results);
    Ok(stored
        .filter_map(|((key, ..), result)| result.is_ok().then_some(key))
        .collect())
}

/// Makes imported keys show up in the list of a server with SASL.
pub async fn index(connections: &Connections, id: &str, keys: Vec<String>) -> Result<()> {
    let mut connection = connections.get(id).await?;
    if connection.uses_sasl() {
        add_to_index(&mut connection.client, keys).await?;
    }
    Ok(())
}

/// Counts the keys of the server, including those that cannot be listed.
pub async fn count(connections: &Connections, id: &str) -> Result<u64> {
    let mut connection = connections.get(id).await?;
    let total = stat(&mut connection.client, "curr_items").await?;
    let reserved = match connection.client.get(INDEX_KEY).await? {
        Some(value) => 1 + parse_names(&value).len() as u64,
        None => 0,
    };
    Ok(total.saturating_sub(reserved))
}

pub async fn get(connections: &Connections, id: &str, key: &str) -> Result<String> {
    let mut connection = connections.get(id).await?;
    let Some(value) = connection.client.get(key).await? else {
        return Err(Error::new("key_not_found", "key not found"));
    };
    if connection.uses_sasl() {
        // Finding a key by name is how one created elsewhere gets into the list.
        add_to_index(&mut connection.client, vec![key.to_owned()]).await?;
    }
    Ok(text(&value))
}

/// `ttl_seconds` counts from now; 0 never expires.
pub async fn set(
    connections: &Connections,
    id: &str,
    key: &str,
    value: String,
    ttl_seconds: u32,
) -> Result<()> {
    if value.is_empty() {
        return Err(Error::invalid("the value cannot be empty"));
    }
    let mut connection = connections.get(id).await?;
    let client = &mut connection.client;
    // Other applications use the flags to know how to read a text value, e.g. as JSON.
    // Those of a binary value (compressed, serialized) would not describe the new text.
    let flags = match client.get(key).await? {
        Some(current) if std::str::from_utf8(&current.data).is_ok() => current.flags,
        _ => 0,
    };
    let value = Value {
        data: value.into_bytes(),
        flags,
    };
    client.set(key, &value, ttl_seconds).await?;
    if connection.uses_sasl() {
        add_to_index(&mut connection.client, vec![key.to_owned()]).await?;
    }
    Ok(())
}

pub async fn delete(connections: &Connections, id: &str, key: &str) -> Result<()> {
    let mut connection = connections.get(id).await?;
    connection.client.delete(key).await?;
    if connection.uses_sasl() {
        let mut keys = read_index(&mut connection.client).await?;
        if keys.remove(key) {
            write_index(&mut connection.client, &keys).await?;
        }
    }
    Ok(())
}

/// Also removes the index, which lives in the same server.
pub async fn flush(connections: &Connections, id: &str) -> Result<()> {
    let mut connection = connections.get(id).await?;
    Ok(connection.client.flush().await?)
}

fn parse_query(query: &str) -> Result<Query> {
    Query::parse(query).map_err(|message| Error::new("invalid_query", message))
}

type Ttls = HashMap<String, u64>;

/// Also returns the time left of every key, when the server can tell it.
async fn all_keys(connection: &mut Connection) -> Result<(BTreeSet<String>, Option<Ttls>)> {
    if connection.uses_sasl() {
        return Ok((read_index(&mut connection.client).await?, None));
    }
    let listed = connection.client.list_keys().await?;
    let now = server_time(&mut connection.client).await?;
    let ttls: Ttls = listed
        .into_iter()
        .filter(|info| !is_reserved(&info.key))
        .map(|info| (info.key, info.expiration.saturating_sub(now)))
        .collect();
    Ok((ttls.keys().cloned().collect(), Some(ttls)))
}

async fn run_query(
    client: &mut Client,
    query: &Query,
    limit: usize,
    keys: BTreeSet<String>,
    ttls: Option<&Ttls>,
) -> Result<Vec<KeyPayload>> {
    let offset = query.offset.unwrap_or(0);
    let needed = limit.saturating_add(offset);
    let order = query.order.unwrap_or(Order {
        field: Field::Key,
        descending: false,
    });
    let by_key = order.field == Field::Key;
    let needs_only_key = query.filter.as_ref().is_none_or(Filter::needs_only_key);

    let mut keys: Vec<String> = keys.into_iter().collect();
    if by_key && order.descending {
        keys.reverse();
    }
    if let Some(filter) = &query.filter {
        keys.retain(|key| filter.matches(key, None) != Some(false));
    }

    // ponytail: other orders and filters by value read every candidate, 100 per round trip.
    let mut results: Vec<KeyPayload> = Vec::new();
    let mut rest = keys.as_slice();
    while !rest.is_empty() && !(by_key && results.len() >= needed) {
        let size = if by_key && needs_only_key {
            (needed - results.len()).min(BATCH_KEYS)
        } else {
            BATCH_KEYS
        };
        let (batch, others) = rest.split_at(size.min(rest.len()));
        rest = others;
        let batch: Vec<&str> = batch.iter().map(String::as_str).collect();
        for (key, value) in client.get_multi(&batch).await? {
            let ttl = ttls.and_then(|ttls| ttls.get(&key).copied());
            let size = value.data.len();
            let value = text(&value);
            let details = Details { value: &value, ttl };
            let matches = |filter: &Filter| filter.matches(&key, Some(&details)) == Some(true);
            if query.filter.as_ref().is_none_or(matches) {
                results.push(KeyPayload {
                    time_until_expiration: ttl.unwrap_or(0),
                    key,
                    value,
                    size,
                });
            }
        }
        if !by_key {
            // Stable, and trimmed at every batch so only what may be returned stays in memory.
            results.sort_by(|a, b| {
                let ordering = match order.field {
                    Field::Ttl => a.time_until_expiration.cmp(&b.time_until_expiration),
                    _ => compare_values(&a.value, &b.value, query.orders_values_as_numbers()),
                };
                if order.descending {
                    ordering.reverse()
                } else {
                    ordering
                }
            });
            results.truncate(needed);
        }
    }
    Ok(results.into_iter().skip(offset).take(limit).collect())
}

fn compare_values(a: &str, b: &str, as_numbers: bool) -> Ordering {
    if as_numbers {
        match (parse_number(a), parse_number(b)) {
            (Some(a), Some(b)) => return a.total_cmp(&b),
            (Some(_), None) => return Ordering::Less,
            (None, Some(_)) => return Ordering::Greater,
            (None, None) => {}
        }
    }
    // ponytail: ignores case but not accents; use `icu_collator` if the locale order matters.
    a.to_lowercase()
        .cmp(&b.to_lowercase())
        .then_with(|| b.cmp(a))
}

async fn server_time(client: &mut Client) -> Result<u64> {
    match stat(client, "time").await {
        Err(error) if error.code == "server_error" => {
            Ok(UNIX_EPOCH.elapsed().unwrap_or_default().as_secs())
        }
        time => time,
    }
}

async fn stat(client: &mut Client, name: &str) -> Result<u64> {
    let stats = client.stats().await?;
    let value = stats.get(name).and_then(|value| value.parse().ok());
    value.ok_or_else(|| {
        let message = format!("the server did not report {name}");
        Error::new("server_error", message)
    })
}

fn is_reserved(key: &str) -> bool {
    key == INDEX_KEY || key.starts_with(SHARD_PREFIX)
}

fn text(value: &Value) -> String {
    String::from_utf8_lossy(&value.data).into_owned()
}

/// Reads a JSON array of strings, skipping anything else.
fn parse_names(value: &Value) -> Vec<String> {
    let names: Vec<serde_json::Value> = serde_json::from_slice(&value.data).unwrap_or_default();
    names
        .into_iter()
        .filter_map(|name| match name {
            serde_json::Value::String(name) => Some(name),
            _ => None,
        })
        .collect()
}

async fn read_shard_names(client: &mut Client) -> Result<Vec<String>> {
    let Some(value) = client.get(INDEX_KEY).await? else {
        return Ok(Vec::new());
    };
    let mut names = parse_names(&value);
    names.retain(|name| name.starts_with(SHARD_PREFIX) && is_valid_key(name));
    Ok(names)
}

async fn read_index(client: &mut Client) -> Result<BTreeSet<String>> {
    let names = read_shard_names(client).await?;
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let shards = client.get_multi(&names).await?;
    Ok(shards
        .iter()
        .flat_map(|(_, shard)| parse_names(shard))
        .filter(|key| is_valid_key(key) && !is_reserved(key))
        .collect())
}

/// Rewrites the index even when the keys are already there, to renew its expiration.
// ponytail: two apps writing at the same time may lose a key from the list; needs CAS.
async fn add_to_index(client: &mut Client, mut new_keys: Vec<String>) -> Result<()> {
    new_keys.retain(|key| !is_reserved(key));
    if new_keys.is_empty() {
        return Ok(());
    }
    let mut keys = read_index(client).await?;
    keys.extend(new_keys);
    write_index(client, &keys).await
}

async fn write_index(client: &mut Client, keys: &BTreeSet<String>) -> Result<()> {
    let old_names = read_shard_names(client).await?;
    let mut names = Vec::new();
    for shard in split_into_shards(keys) {
        let name = format!("{SHARD_PREFIX}{:02}__", names.len() + 1);
        client.set(&name, &shard, INDEX_TTL_SECONDS).await?;
        names.push(name);
    }
    let list = json_value(&names);
    client.set(INDEX_KEY, &list, INDEX_TTL_SECONDS).await?;
    for name in old_names.iter().filter(|name| !names.contains(name)) {
        client.delete(name).await?;
    }
    Ok(())
}

fn split_into_shards(keys: &BTreeSet<String>) -> Vec<Value> {
    let mut shards: Vec<Vec<&String>> = Vec::new();
    let mut size = MAX_SHARD_BYTES;
    for key in keys {
        // The quotes and the comma; escapes are rare enough for the margin to cover.
        let key_size = key.len() + 3;
        if size + key_size > MAX_SHARD_BYTES {
            shards.push(Vec::new());
            size = 0;
        }
        size += key_size;
        shards.last_mut().expect("just pushed").push(key);
    }
    shards.iter().map(json_value).collect()
}

fn json_value(names: &(impl Serialize + ?Sized)) -> Value {
    Value {
        data: serde_json::to_vec(names).expect("strings always serialize"),
        flags: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_values() {
        let sorted = |mut values: Vec<&'static str>, as_numbers| {
            values.sort_by(|a, b| compare_values(a, b, as_numbers));
            values
        };
        assert_eq!(
            sorted(vec!["b", "B", "a", "C"], false),
            ["a", "b", "B", "C"]
        );
        assert_eq!(
            sorted(vec!["x", "10", "9", "-1.5"], true),
            ["-1.5", "9", "10", "x"]
        );
        assert_eq!(sorted(vec!["10", "9"], false), ["10", "9"]);
    }

    #[test]
    fn splits_a_large_index() {
        assert!(split_into_shards(&BTreeSet::new()).is_empty());
        let keys: BTreeSet<String> = (0..20_000).map(|n| format!("{n:0>60}")).collect();
        let shards = split_into_shards(&keys);
        assert!(shards.len() > 1);
        assert!(
            shards
                .iter()
                .all(|shard| shard.data.len() <= MAX_SHARD_BYTES)
        );
        let joined: BTreeSet<String> = shards.iter().flat_map(parse_names).collect();
        assert_eq!(joined, keys);
    }
}
