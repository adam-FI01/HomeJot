# HomeJot: under the hood

For people who want to configure, hack on or review HomeJot: settings, the tech stack, how it fits together, the development setup, CI and releases. To just install and use it, see the [README](../README.md).

## Settings

All data lives in `/data` inside the container: `homejot.db` (SQLite) and `backups/`, one copy per night. The app runs as UID 1000, so a host folder mounted there must be writable by that user (`sudo chown 1000:1000 ./data`).

| Variable              | Default | Purpose                                              |
| --------------------- | ------- | ---------------------------------------------------- |
| `HOMEJOT_PORT`        | `8080`  | HTTP port inside the container                       |
| `HOMEJOT_DATA_DIR`    | `/data` | Folder that holds `homejot.db` and `backups/`        |
| `HOMEJOT_BACKUP_HOUR` | `3`     | Hour of the nightly backup, in the container's `TZ`  |
| `HOMEJOT_BACKUP_KEEP` | `7`     | Nightly backups to keep (`0` turns them off)         |
| `TZ`                  | `UTC`   | Time zone for the backup hour                        |
| `HOMEJOT_TRUST_PROXY` | `private` | When to believe `X-Forwarded-For` for the sign-in limit: `private` (only from a loopback or private address, where Tailscale Serve or a reverse proxy sits), `always` or `never` |

Wrong passwords are slowed down per address (after 5 tries) and per username (after 20), each wait longer than the last, up to 15 minutes.

## Tech stack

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
docs/       This page, and the screenshots and GIFs for the README
Dockerfile  Multi-stage, multi-arch image build
compose.yaml
.github/    CI, image publishing, releases, branch rulesets, Dependabot
```

## Development

You need Node 26 (see [`.nvmrc`](../.nvmrc)).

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

## Commands

`node main.js reset-password <username>` (with Docker: `docker exec -it homejot node main.js reset-password <username>`) sets a new random password, prints it, and signs out every device. It writes to `homejot.db` directly and is safe while the server runs.

## API

The web app talks to the server over a small JSON API under `/api` and one WebSocket at `/sync`. Every call except health and sign-in needs a device token (`Authorization: Bearer …`).

| Area    | Endpoints |
| ------- | --------- |
| Health  | `GET /api/health` |
| Sign-in | `GET /api/auth/status`, `POST /api/auth/setup` (first run), `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/password` |
| Account | `GET /api/me`, `GET /api/devices`, `DELETE /api/devices/{id}` |
| Search  | `GET /api/search?q=` |
| Import  | `POST /api/import/joplin/preview` (body: a `.jex` file, or a tar of a Markdown export), `POST /api/import/joplin/{previewId}` |
| Sync    | WebSocket `/sync` (Hocuspocus protocol), one connection for every document |

### Joplin import

The import runs on the server, in `server/src/import`:

- The body is read as it streams in (`tar.ts`). Only `.md` entries are kept; attachment files are skipped, so a large
  export costs little memory. The web app packs a picked Markdown export folder into a tar the same way.
- `joplin.ts` reads Joplin's item format (title, body, then `key: value` lines; type 1 note, 2 notebook, 4 resource,
  5 tag, 6 note-tag link) or a Markdown export with optional front matter. Encrypted items, trashed items and conflict
  copies are left out and reported.
- `markdown.ts` turns Joplin Markdown into editor content (via `marked`), with single line breaks kept as breaks as in
  Joplin. `importer.ts` checks every note against the editor's schema (`@homejot/shared/editor`, the same extension list
  the web app uses), so an imported note opens without being changed and keeps its dates.
- Ids are derived from Joplin's (`jop-<note id>`, `jopf-<notebook id>`; a hash of the path for Markdown exports), which
  is what makes a second import skip what is already there.
- The preview is kept on the server for 30 minutes, so the file is uploaded once.

## Branches and releases

```
feature/* ──PR──► qa ──PR──► main ──► ghcr.io/adam-fi01/homejot:latest
                                  └─ tag v1.2.3 ──► :1.2.3, :1.2 and a GitHub release
```

- **`qa`** is the integration branch. Feature, fix and Dependabot PRs target `qa` and are squash-merged once CI passes.
- **`main`** is the release branch. It only accepts a pull request from `qa`, which is enforced by the required `Source branch is qa` check, and that PR is merged with a merge commit so the two branches stay in sync.
- Both branches are protected by the rulesets in [`.github/rulesets`](../.github/rulesets). Changes need a pull request with passing checks, and force pushes and deletion are blocked.
- Pull requests run the type checks, unit tests, build and end-to-end tests, plus a quick amd64 image build. The full amd64 + arm64 image is built and published **only from `main`**.
- **Releasing** a version: bump the version in the `package.json` files, move the `Unreleased` notes in [`CHANGELOG.md`](../CHANGELOG.md) under the new version, merge `qa` into `main`, then tag that merge commit (`git tag v1.2.3 && git push origin v1.2.3`). The tag publishes `:1.2.3` and `:1.2` images and creates the GitHub release from the changelog. Tags on any commit not on `main` are refused.
- To stay on a version, use `ghcr.io/adam-fi01/homejot:1.0.0` (or `:1.0` for patch updates) instead of `:latest`.

Dependabot checks the npm packages, the Docker base image, the compose file and the GitHub Actions every week, in grouped pull requests into `qa`.
