# Changelog

All notable changes to HomeJot. Versions follow [Semantic Versioning](https://semver.org): a new major
version may need you to do something when upgrading; minor and patch versions never do.

## [Unreleased]

## [1.1.0] - 2026-12-24

### Added

- **Import from Joplin** in Settings. Pick a `.jex` export (or a Markdown export folder) and see what will come across
  before anything is saved. Notebooks become folders at any depth, tags become hashtags, checklists, tables and code
  come across, and created and updated dates are kept. Importing the same export again skips notes already imported.
  Pictures and attachments show as a placeholder until HomeJot can store attachments.

### Fixed

- Opening a note before it had finished downloading to a device no longer adds a blank title at the top of it.

### Security

- A malformed sync connection or a very large sign-in request, sent without signing in, can no longer stop the server.
- The limit on wrong passwords now also holds when many guesses arrive at the same moment.
- Updated the web server and sync libraries, including their latest security fixes.

## [1.0.1] - 2026-12-19

### Fixed

- Renaming the **Notes** folder no longer comes undone when you sign in on a new device. The server now creates
  the default folder, not each device.
- A device you sign out from Settings, or by changing the password, now goes to the sign-in page right away.
  Before, it stayed on its notes looking connected but stopped syncing.
- The limit on wrong passwords can no longer be dodged by sending a made-up `X-Forwarded-For` header, and a flood
  of tries no longer resets it. Wrong passwords are now also limited per username.

### Added

- **Forgot your password?** `docker exec -it homejot node main.js reset-password <username>` sets a new one and
  signs out every device. The sign-in page links to the steps in the
  [Raspberry Pi guide](https://github.com/adam-FI01/homejot/blob/main/docs/raspberry-pi.md#forgot-your-password).
- The app version is shown at the bottom of the sidebar.
- `HOMEJOT_TRUST_PROXY` (default `private`) says when to believe `X-Forwarded-For`. The Pi setup with Tailscale
  Serve needs no change. See the [settings](https://github.com/adam-FI01/homejot/blob/main/docs/technical.md#settings).
- End-to-end tests for Settings: appearance, color labels, signing out a device and changing the password.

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

[Unreleased]: https://github.com/adam-FI01/homejot/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/adam-FI01/homejot/releases/tag/v1.1.0
[1.0.1]: https://github.com/adam-FI01/homejot/releases/tag/v1.0.1
[1.0.0]: https://github.com/adam-FI01/homejot/releases/tag/v1.0.0
