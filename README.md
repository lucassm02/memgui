# MemGUI - Memcached GUI Client

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="asset/images/logo-white.svg" />
    <img src="asset/images/logo.svg" alt="MemGUI logo" width="140" />
  </picture>
</p>

[![Latest Release](https://img.shields.io/github/v/release/lucassm02/memgui?color=blue&label=Download)](https://github.com/lucassm02/memgui/releases)
[![License: Non-Commercial Use Only](https://img.shields.io/badge/license-NCU-orange.svg)](LICENCE.md)

Website: <https://lucassm02.github.io/memgui/>

MemGUI is a desktop GUI client for Memcached. Manage keys, monitor stats, run bulk operations, and use a custom search DSL with query history to move fast across local, staging, or production servers. Connect securely with SASL or SSH without the CLI.

![Key list filtered by a query, with a JSON value open](docs/screenshots/keys.png)

## What's new in 2.0

- Rewritten in Rust with Tauri: the Windows installer went from 92 MB to 5 MB
- New interface with a sidebar, a details panel, and light and dark themes
- Username and password (SASL) work for listing, reading and writing keys
- Quick search with Ctrl K for connections, keys and actions
- Saved connections from 1.x are kept

## Memcached GUI Client Features

- Key management for Memcached (create, edit JSON or text, delete, inspect)
- Custom search DSL for key/value filters, ordering, and limits
- Query history to reuse recent searches quickly
- Threaded key search for responsive filtering
- Export filtering by DSL for targeted dumps
- Dump import/export for backup and migration
- SSH connections with host key verification
- Storage encryption for local data and SSH secrets
- Bulk delete with confirmation to avoid accidental data loss
- Multi-server connections with inline editing and quick switching
- SASL authentication support for secured Memcached instances
- Auto-refresh with live key counts
- Server statistics (uptime, memory usage, cache hits, slabs)
- Update notices and auto-update availability for desktop builds
- Multi-language UI with a persistent language selector and fallback language

## Quick Start

1. Download the latest build from <https://github.com/lucassm02/memgui/releases>
2. Choose the installer (Windows), the AppImage or the deb (Linux)
3. Launch MemGUI and add your Memcached connection
4. Manage keys, search, and monitor stats in the GUI

## Documentation

- Usage guide and full feature walkthrough: docs/guide.md
- Screenshots gallery: docs/screenshots/

## Download

Get the latest build from the Releases page: <https://github.com/lucassm02/memgui/releases>

| System            | File                              |
| ----------------- | --------------------------------- |
| Windows           | `MemGUI_<version>_x64-setup.exe`  |
| Debian and Ubuntu | `MemGUI_<version>_amd64.deb`      |
| Other Linux       | `MemGUI_<version>_amd64.AppImage` |

## Contributing

While MemGUI is licensed for non-commercial use, feedback and collaboration are welcome. Open an issue for bugs or feature requests, or submit a pull request with improvements.

## License

This project is licensed under the Non-Commercial Use Only License. You are granted a limited, non-exclusive, and non-transferable license to use this software for personal, educational, or non-commercial research purposes only. Commercial use - including selling, offering paid services, or integrating this software into commercial products - is strictly prohibited. For full details, see LICENCE.md.
