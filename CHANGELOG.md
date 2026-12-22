# Changelog

All notable changes to this project will be documented in this file. This project adheres to [Semantic Versioning](https://semver.org/) and uses the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [2.0.0] - 2026-12-22

### Added

- **Username and password (SASL)** now work for listing, reading and writing keys.
- **New interface** with a sidebar, a details panel and light and dark themes.
- **Quick search** with Ctrl K for connections, keys and actions.
- **New logo**, in white for the dark theme and light blue for the light one.
- **Warnings** for values close to the 1 MB limit and for lists cut at 500 thousand keys.

### Changed

- **Rewritten in Tauri and Rust**, with a much smaller installer. MemGUI 1.3 updates itself to this version and saved connections are kept.
- **Default search limit** raised from 10 to 50 keys.
- **Binary values** can no longer be edited, because saving them corrupted the data.

### Fixed

- **Failed connection switch** no longer drops the current connection.
- **TTL above 30 days** no longer makes the key expire at once.
- **SSH host confirmation** when connecting.

## [1.3.1] - 2026-01-27

### Added

- **Query language** for key/value/ttl filtering with ordering and limits.
- **Key list UI** refreshed for a clearer and faster browsing experience.
- **Export filtering** by DSL.
- **Query history** to recall recent searches.
- **Help button** for quick access to guidance.
- **Connection reactivation** to resume existing sessions.
- **Fallback language** when a translation key is missing.

### Changed

- **Key search component** streamlined with targeted improvements.
- **Private key selection** no longer filters by file.
- **Internal refactors** to remove ineffective overengineering.

### Fixed

- **Translation strings** corrected across locale files.

## [1.3.0-beta] - 2026-01-21

### Added

- **Query language** for key/value/ttl filtering with ordering and limits.
- **Key list UI** refreshed for a clearer and faster browsing experience.

## [1.2.0] - 2026-01-16

### Added

- **SSH connections** with an improved connection flow.
- **Key import/export** plus **data import** improvements.
- **Encryption support** for stored data.
- **Lightweight index update listener** for new keys.
- **Auth-specific index events and queue updates** in the API.
- **Experimental CI pipeline** to generate builds.

### Changed

- **Memcached connection layer** refactored for clearer structure.
- **NeDB storage path** now uses the OS default app data directory.
- **Key index architecture** sharded with centralized reserved keys.
- **Index reuse and stale key pruning** for faster key lookups.
- **Cachedump processing** reuses results and reads full slabs.
- **Search limits** and **data size display** refined in the API/UI.
- **UI polish** across menus, confirmation modal, and dump modal spacing.
- **Translation strings** corrected for UI copy.
- **Env loading** now uses dotenv and ignores reserved keys in limits.

### Fixed

- **Infinite loading** when selecting the active connection.
- **Key count** no longer includes reserved keys.

### Security

- **Security limitations and optimizations** applied across the app.

## [1.1.0] - 2025-12-12

### Added

- **Connection editing** directly from the connection list via the existing modal flow.
- **Bulk key deletion** endpoint and UI action to remove all keys from the current server.
- **Update and auto-update notices** surfaced in the UI/Electron shell when new builds are available.
- **Server key count** displayed across the key list and statistics screens.
- **Mandatory field warnings** in the create-key form to prevent empty submissions.
- **Internationalization (i18n)** across the UI using i18next with language auto-detection (browser) and persistence via storage.
- **Language Selector** in the header (connected and disconnected views) to switch between Portuguese (Brazil) and English.
- **Locale Files & Provider**: structured translation resources for `pt-BR` and `en`, plus a dedicated provider/hook to manage language changes.
- **Documentation** on how to add new languages, where to place locale files, and how detection/persistence works.

### Changed

- **Key search** now handled in the backend with optimized queries and a refreshed key list experience.
- **Connection switching and list UI** refined for smoother transitions and clearer presentation.
- **General UI polish** across headers, modals, and button tones for better layout and readability.
- **UI Text & Error Messages** now sourced from translation keys instead of hardcoded strings.
- **Statistics & Modals** updated to render translated labels, placeholders, and messages using the translation hooks.

### Fixed

- **Expiration calculations** now handle negative `timeUntilExpiration` values correctly.
- **Zero-length responses** fallback added to avoid crashes when reading empty payloads.
- **Header alignment** adjusted to keep UI elements centered.

## [1.0.0] - 2025-02-11

### Added

- **Welcome Screen** displaying a welcome message, a “Create New Connection” button, and a setup guide.
- **Connection Creation/Editing Form** supporting username, password, and timeout (SASL).
- **Disclaimer** about key management limitations when using SASL authentication.
- **Enhanced Key Listing** with a search bar (including regex support) and a selectable number of displayed results.
- **Auto-Update Functionality** to automatically refresh the key list.
- **Data Visualization Modal** for detailed inspection of key values (e.g., JSON).
- **Data Formats (TEXT, JSON, etc.)** when creating/editing keys.
- **Statistics Screen** showing Memcached server metrics (uptime, connections, GET/SET, memory usage, slabs, etc.).

### Changed

- **Project Organization**:
  - Added a routing system to improve navigation structure.
  - Reconfigured folders and build settings to avoid conflicts.
- **User Experience (UI/UX)**:
  - Introduced new icons, logos, and layouts compatible with the application theme.
  - Streamlined the flow for creating, editing, and viewing keys.
  - Removed extra loading steps during auto-updates, making the process smoother.

### Fixed

- **More Robust Error Handling**, preventing application crashes with invalid inputs.
- **Script path** and build process corrections.
- **Window Title Handling** so it is not improperly displayed in browser environments.
- **Form Value Type Conversion**, ensuring consistent data submission (e.g., numeric vs. string values).
- **Local Storage** switched from `localStorage` to `API Storage` to bypass limitations and prevent data loss.
- **Statistics Fields** adjustments, fixing calculations for requests per second and size metrics.

### Removed

- _(No existing features from the previous version were removed; any items not present before are simply not included.)_

## [0.1.0] - 2025-02-02

### Added

- **Initial Release**:
  - Complete release of MemGUI.
  - Graphical user interface for managing Memcached databases and cache.
  - Key management functionalities:
    - Create, edit, and delete keys.
    - Display key details such as key name, stored value, TTL, and content size.
  - Multi-server support for connecting to multiple Memcached instances simultaneously.
  - User-friendly interface with both light and dark modes.
  - Navigation improvements for efficient key and server management.
  - Visual examples with screenshots for connection screen, key list, key creating, key editing, and switch connection.
