# Changelog

All notable changes to HomeJot. Versions follow [Semantic Versioning](https://semver.org): a new major
version may need you to do something when upgrading; minor and patch versions never do.

## [Unreleased]

### Added

- **Import from Joplin** in Settings. Pick a `.jex` export (or a Markdown export folder) and see what will come across
  before anything is saved. Notebooks become folders at any depth, tags become hashtags, checklists, tables and code
  come across, and created and updated dates are kept. Importing the same export again skips notes already imported.
  Pictures and attachments show as a placeholder until HomeJot can store attachments.

## [1.0.0] - 2026-12-14

The first version: the web app and server. See the [Raspberry Pi guide](https://github.com/adam-FI01/homejot/blob/main/docs/raspberry-pi.md) to install it.

### Added

- **Notes that sync.** Each note is saved on the device first and merges through the server, so two
  offline edits to the same note both survive. The sidebar shows Synced, Syncing, Offline or Can't reach server.
- **Folders inside folders**, shown as a tree you can collapse, rename, move and delete.
- **Rich text** with Markdown shortcuts, checklists whose done items sink to the bottom, and tables.
- **Seven color labels** you can rename, several per note, plus optional `#hashtags`.
- **Quick view**: Ctrl+K (⌘K on a Mac), type, read, tick, Esc.
- **Search** across every note.
- **System, Light or Dark** appearance, on phone, tablet, laptop and wide screens.
- **Recently deleted** for 30 days, and nightly backups into `/data/backups`.
- **Sign-in** with one account and per-device sign-out from Settings.
- **Installable web app** that works offline.
- One multi-arch container image (`linux/amd64`, `linux/arm64`) that idles at about 20 MB of memory. Every published
  image is started on both architectures before release.
- A [Raspberry Pi install guide](https://github.com/adam-FI01/homejot/blob/main/docs/raspberry-pi.md), including how to restore a backup.
- A clear message at startup when the data folder isn't writable, saying which `chown` to run.

[Unreleased]: https://github.com/adam-FI01/homejot/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/adam-FI01/homejot/releases/tag/v1.0.0
