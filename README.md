# HomeJot

[![CI](https://github.com/adam-FI01/homejot/actions/workflows/ci.yml/badge.svg)](https://github.com/adam-FI01/homejot/actions/workflows/ci.yml)
[![Docker image](https://github.com/adam-FI01/homejot/actions/workflows/docker.yml/badge.svg)](https://github.com/adam-FI01/homejot/actions/workflows/docker.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<p align="center"><strong>Your notes, on your own server, on every device.</strong></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/laptop-dark.png">
  <img src="docs/img/laptop-light.png" alt="HomeJot on a laptop: the folder tree, color labels and hashtags, a list of notes, and a note with a checklist" width="100%">
</picture>

A self-hosted notes app that feels like Apple Notes. HomeJot ships as one small container with an embedded SQLite database, so it runs on a Raspberry Pi as easily as on a desktop, and it idles at about 20 MB of memory. Every device signs in with a username and password and stays in sync: edits are saved on the device first and merge through the server, so two offline edits to the same note both survive. There is no conflicts folder.

> **Status:** the web app and server work day to day. Desktop apps and an import from Joplin come next.

## What it does

- **Install it like an app.** Add HomeJot to your home screen or dock; it opens in its own window and works without a connection. Changes made offline are kept on the device and sent when it's back.
- **Sync you can trust.** One sign-in per device, no setup links. The dot at the bottom of the sidebar always says where things stand: Synced, Syncing, Offline (n changes waiting) or Can't reach server.
- **Folders inside folders.** A collapsible tree as deep as you like. Each note lives in one folder.
- **Rich text.** Headings, lists, Markdown shortcuts as you type, tables, and checklists whose done items sink to the bottom.
- **Color labels.** Seven Finder-style colors you can rename, several per note, and a filter for each.
- **Hashtags.** Type `#pi` anywhere in a note and it shows up under Hashtags. Optional, and separate from colors.
- **Quick view.** Press Ctrl+K (⌘K on a Mac), type a few letters, read or tick a box, and Esc to go back.
- **Search** across the title and text of every note.
- **Appearance.** System, Light or Dark, on phone, tablet, laptop and wide screens.
- **Recently deleted.** Deleted notes stay for 30 days before they are removed for good.
- **Your data.** One folder holds the database and a backup from every night.

## Screens

Light and dark, following the device's setting or chosen in Settings.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/img/phone-light.png" alt="HomeJot on a phone in light mode: folders, colors and hashtags" width="300"></td>
    <td align="center" width="50%"><img src="docs/img/phone-dark.png" alt="HomeJot on a phone in dark mode: folders, colors and hashtags" width="300"></td>
  </tr>
</table>

## Quick start

With Docker:

```bash
docker run -d --name homejot -p 127.0.0.1:8090:8080 -v ./data:/data ghcr.io/adam-fi01/homejot:latest
```

Or with Compose, using the [`compose.yaml`](compose.yaml) in this repo:

```bash
docker compose up -d
```

Images are published for `linux/amd64` and `linux/arm64` (Raspberry Pi 4 and up).

**Put it behind HTTPS.** Offline mode and installing the app need a secure connection, so the examples above only listen on `127.0.0.1`. With [Tailscale](https://tailscale.com/kb/1312/serve), for example:

```bash
sudo tailscale serve --bg --https=8444 http://127.0.0.1:8090
```

Then open `https://<your-host>.<tailnet>.ts.net:8444`. On the first visit you create the account; every other device signs in with the same username and password, and Settings lists the devices and can sign one out.

All data lives in `/data` inside the container: `homejot.db` (SQLite) and `backups/`, one copy per night. Mount a host folder or volume there to keep it, and copy the folder to move HomeJot to another machine. The app runs as UID 1000, so a host folder must be writable by that user (`sudo chown 1000:1000 ./data`).

| Variable              | Default | Purpose                                              |
| --------------------- | ------- | ---------------------------------------------------- |
| `HOMEJOT_PORT`        | `8080`  | HTTP port inside the container                       |
| `HOMEJOT_DATA_DIR`    | `/data` | Folder that holds `homejot.db` and `backups/`        |
| `HOMEJOT_BACKUP_HOUR` | `3`     | Hour of the nightly backup, in the container's `TZ`  |
| `HOMEJOT_BACKUP_KEEP` | `7`     | Nightly backups to keep (`0` turns them off)         |
| `TZ`                  | `UTC`   | Time zone for the backup hour                        |

---

# Under the hood

Everything below is for people who want to run, hack on or review the code: the tech stack, how it fits together, the development setup, CI and releases.

| Layer    | Choice                                           | Why |
| -------- | ------------------------------------------------ | --- |
| Frontend | Angular 22 (standalone, signals, zoneless), TipTap 3 editor | Typed, small production bundle, a solid rich text editor |
| Sync     | Yjs documents over one WebSocket, Hocuspocus     | Edits merge on their own, offline edits included |
| Backend  | Node 26 with Hono, bundled into one file by esbuild | No `node_modules` in the image, about 20 MB at idle |
| Storage  | SQLite through `node:sqlite`, WAL, FTS5 search   | No database server to run and no native modules; one file to back up |
| Delivery | Multi-stage Docker build, GHCR                   | `docker run` and done, on x86 or ARM |
| Testing  | Vitest unit tests, Playwright end to end         | Two devices editing offline, at four screen sizes, light and dark |

## Architecture

```
┌──────────────────────────── one container ────────────────────────────┐
│  Node 26 (server/dist/main.js)                                          │
│   ├── /          Angular PWA (service worker, IndexedDB per device)    │
│   ├── /api/**    sign-in, devices, search, health                      │
│   └── /sync      WebSocket: Yjs updates through Hocuspocus             │
│        │                                                               │
│        └── node:sqlite ──► /data/homejot.db (WAL)  + /data/backups/    │
└────────────────────────────────────────────────────────────────────────┘
```

Design notes:

- **Local first.** Each note is a [Yjs](https://yjs.dev) document, and a small per-user index document holds the folder tree, note titles, colors and pins. The web app keeps every document in IndexedDB and edits it there, then sends small updates to the server, which merges them and stores the result. Notes with changes the server has not confirmed are remembered across reloads and sent when the device is back online.
- **One deployable.** The server serves the built web app and sends client-side routes to `index.html`, so deep links work.
- **Small footprint.** The server is bundled into a single file with no dependencies at runtime, and the heap is capped at 128 MB. It idles at about 20 MB.
- **Fast multi-arch builds.** Pull requests build amd64 only. The arm64 image is built only when publishing.

## Project layout

```
shared/     Note model and sync types used by the server and the apps
server/     Node server: sign-in, Yjs sync, SQLite, search, backups
web/        Angular PWA with the TipTap editor
e2e/        Playwright end-to-end tests
docs/       Screenshots for this README
Dockerfile  Multi-stage, multi-arch image build
compose.yaml
.github/    CI, image publishing, releases, branch rulesets, Dependabot
```

## Development

You need Node 26 (see [`.nvmrc`](.nvmrc)).

```bash
npm install
npm run dev:server   # API and sync on :8080, rebuilds on change
npm run dev:web      # Angular on :4200, proxies /api and /sync to :8080
```

Then open `http://localhost:4200`. The dev server keeps its data in `server/data`, which git ignores.

Type checks, tests and a full build:

```bash
npm run typecheck
npm test             # shared, server and web unit tests
npm run build
docker build -t homejot .
```

End-to-end tests drive the built app in Chromium. They start the server on port 8095 with an empty data folder, so build first:

```bash
npm run build
npx playwright install chromium
npm run e2e
```

They cover first run, folders, notes, colors and hashtags, two devices syncing (including both editing offline and merging), quick view, and every breakpoint in light and dark.

## API

The web app talks to the server over a small JSON API under `/api` and one WebSocket at `/sync`. Every call except health and sign-in needs a device token (`Authorization: Bearer …`).

| Area    | Endpoints |
| ------- | --------- |
| Health  | `GET /api/health` |
| Sign-in | `GET /api/auth/status`, `POST /api/auth/setup` (first run), `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/password` |
| Account | `GET /api/me`, `GET /api/devices`, `DELETE /api/devices/{id}` |
| Search  | `GET /api/search?q=` |
| Sync    | WebSocket `/sync` (Hocuspocus protocol), one connection for every document |

## Branches and releases

```
feature/* ──PR──► qa ──PR──► main ──► ghcr.io/adam-fi01/homejot:latest
                                  └─ tag v1.2.3 ──► :1.2.3, :1.2 and a GitHub release
```

- **`qa`** is the integration branch. Feature, fix and Dependabot PRs target `qa` and are squash-merged once CI passes.
- **`main`** is the release branch. It only accepts a pull request from `qa`, which is enforced by the required `Source branch is qa` check, and that PR is merged with a merge commit so the two branches stay in sync.
- Both branches are protected by the rulesets in [`.github/rulesets`](.github/rulesets). Changes need a pull request with passing checks, and force pushes and deletion are blocked.
- Pull requests run the type checks, unit tests, build and end-to-end tests, plus a quick amd64 image build. The full amd64 + arm64 image is built and published **only from `main`**.
- **Releasing** a version: bump the version in the `package.json` files, move the `Unreleased` notes in [`CHANGELOG.md`](CHANGELOG.md) under the new version, merge `qa` into `main`, then tag that merge commit (`git tag v1.2.3 && git push origin v1.2.3`). The tag publishes `:1.2.3` and `:1.2` images and creates the GitHub release from the changelog. Tags on any commit not on `main` are refused.
- To stay on a version, use `ghcr.io/adam-fi01/homejot:1.0.0` (or `:1.0` for patch updates) instead of `:latest`.

Dependabot checks the npm packages, the Docker base image, the compose file and the GitHub Actions every week, in grouped pull requests into `qa`.

## Roadmap

- [x] Spec and designs
- [x] Server, sync and web app (folders, rich text, colors, hashtags, quick view, search, backups)
- [x] CI, multi-arch image, Dependabot, protected `qa` and `main`, release tags
- [ ] First release (see the pre-release checklist issue)
- [ ] Desktop apps for Mac, Windows and Linux (Tauri)
- [ ] Import from Joplin, run side by side, retire Joplin

## License

[MIT](LICENSE)
