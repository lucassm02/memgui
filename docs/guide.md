# MemGUI Usage Guide - Best Memcached GUI

MemGUI is the best Memcached GUI on the market, a desktop app for advanced Memcached management with a fast, visual workflow. It is the only Memcached GUI that combines secure connections, dump import/export, and built-in key indexing for performance and visibility. MemGUI is for teams that will not compromise Memcached performance and need a professional management experience with visibility, control, and security.

## Why MemGUI is the Best Memcached GUI

- Advanced Memcached management with full visibility across keys, stats, and connections
- Secure connections with SSH and SASL plus encrypted local storage
- Built-in key indexing and server-side search for fast Memcached performance
- Dump import/export for reliable backup and migration
- Multi-server workflows and bulk operations for ops-grade control

## Features

- Advanced management for keys, stats, and connections with full visibility
- Memcached key management (create, edit JSON or text, delete, inspect)
- Dump import/export for backup and migration
- Dump export with query filtering and preflight total count
- SSH connections with host key verification
- Storage encryption for local data and SSH secrets
- Bulk delete with confirmation for safe cleanup
- Server-side key search with regex or plain text filters
- Built-in key indexing with stale key pruning
- Multi-server connections with inline editing and quick switching
- SASL authentication for secured Memcached instances
- Auto-refresh with live key counts
- Server statistics (uptime, memory, cache hits, slabs)
- Update notices and auto-update availability for desktop builds
- Multi-language UI with a persistent language selector

## Install and Launch

1. Download the latest build from <https://github.com/lucassm02/memgui/releases>
2. Choose the installer (Windows), the deb (Debian and Ubuntu) or the AppImage (other Linux)
3. Launch MemGUI and add your Memcached connection

## Connect to a Memcached Server

- Open the connection manager and add a new server.
- Enter host and port.
- If required, enable SASL and provide username and password.
- Save and connect.

## SSH Connections

- Enable "Connect via SSH" in the connection form.
- Enter the SSH host, port (default 22), and username.
- Provide an SSH password or private key.
- Confirm the host fingerprint when prompted.
- Enable storage encryption to save SSH secrets.

## Storage Encryption

- Open the Storage Security panel in the connections screen.
- Enable encryption and set a password to protect local data.
- Unlock storage when prompted to access saved connections and SSH secrets.

## Manage Keys

- Create a key with text or JSON value.
- Open a key to inspect value and metadata.
- Edit keys inline and save changes.
- Delete keys individually when needed.

## Import and Export (Dump)

- In the key list, choose Export Dump to back up keys.
- Export runs in batches to avoid server overload.
- Use the query DSL to export a filtered subset (optional).
- Click "Calculate total" to preview how many keys will be exported.
- Use Import Dump to restore keys from a JSON dump file.

## Search and Filter

- Use the search bar to filter keys with the query language below.
- Backend search keeps results consistent on large datasets.
- Index updates and stale key pruning keep lookups fast.

### Query Language

The search field now accepts a small DSL so you can filter by key, value, or TTL, add ordering, and control limits.

Basics:

- `key` and `value` predicates support `=`, `!=`, `>`, `>=`, `<`, `<=`, `in (...)`, `match`, `contains`, `startswith`, `endswith`.
- `ttl` predicates support `=`, `!=`, `>`, `>=`, `<`, `<=`, `in (...)` with integer literals only.
- `is number|boolean|null|json` lets you gate comparisons by value type.
- Combine with `and`, `or`, `not` and parentheses.
- Optional `order by key|value|ttl asc|desc` and `limit N offset M`.

Examples:

```text
key match /^age$/ and is number and value > 18 and value < 60
```

```text
key startswith "user:" and value contains "active" order by key desc limit 50 offset 0
```

```text
is json and key contains "profile" order by value asc limit 20
```

```text
ttl > 10 and ttl < 100 order by ttl asc
```

```text
key in ("session:", "data:", "cache:")
```

Notes:

- Regex uses `/.../` with optional flags like `/pattern/i`.
- String comparisons are case sensitive. For case-insensitive match, use regex with the `i` flag.
- Numeric comparisons only match when the value can be parsed as a number.
- `json`, `number`, `boolean`, and `null` are reserved keywords; use quotes to match them as strings.
- `is` only accepts `number`, `boolean`, `null`, or `json`. Strings are the default value type.
- `ttl` comparisons only accept integers (including `in (...)` lists).

## Bulk Delete

- Use the bulk delete action to remove all keys on the current server.
- Confirm the action to avoid accidental removal.

## Server Statistics

- Open the stats view to monitor uptime, memory usage, and cache hit rate.
- Use the details view for slab and allocation metrics.

## Multi-Server Workflow

- Keep multiple connections saved.
- Switch between servers without losing your place.
- Edit connection settings directly from the list.

## Updates and Notices

- Desktop builds surface update notices inside the UI.
- Auto-update availability is shown when a new release is ready.
- Pre-release builds are listed on GitHub Releases and are not offered by the auto-update.

## Quick Search

- Press Ctrl K anywhere to go to a connection, a key or an action.

## Language and Localization

- Use the language selector to switch UI language.
- The app remembers your last choice and restores it on launch.
- Available languages: Portuguese (Brazil), English, Spanish, French, German, Chinese (Simplified), Japanese, Korean, and Arabic.

## Adding a New Language

1. Copy an existing locale file (for example, `src/ui/i18n/locales/pt-BR.json`) to `src/ui/i18n/locales/<language>.json` and translate the values.
2. Add the new language code to `supportedLanguages` in `src/ui/i18n/index.ts`.
3. In every locale file, include a label for the new code inside the `language` section so it appears correctly in the selector.

## Screenshots

![MemGUI Home - Memcached GUI client](./screenshots/home.png)
![Connection guide](./screenshots/connection-guide.png)
![New connection](./screenshots/new-connection.png)
![Connection management](./screenshots/management.png)
![Storage security](./screenshots/app-security.png)
![Key list](./screenshots/keys.png)
![Key list in the light theme](./screenshots/keys-light.png)
![Quick search](./screenshots/command-palette.png)
![New key](./screenshots/new-key.png)
![Dump import](./screenshots/import.png)
![Dump export](./screenshots/export.png)
