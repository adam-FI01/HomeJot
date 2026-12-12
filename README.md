# HomeJot

Your notes, on your own server. HomeJot feels like Apple Notes, runs as one
small container on a home server (it idles at about 20 MB of memory), and
syncs reliably to every device: edits are saved on the device first and merge
automatically through the server, so two offline edits to the same note both
survive. There is no conflicts folder.

- Folders inside folders, shown as a tree
- Rich text with Markdown shortcuts, checklists whose done items sink to the bottom, tables
- Seven Finder-style color labels you can rename, plus optional `#hashtags`
- Quick view: press Ctrl+K (⌘K on a Mac), type, read, tick, Esc
- System, Light or Dark appearance
- Recently deleted for 30 days, nightly backups
- Installable web app that works offline, on phone, tablet, laptop and wide screens

## Run it

```sh
docker run -d --name homejot -p 127.0.0.1:8090:8080 -v ./homejot-data:/data ghcr.io/adam-fi01/homejot:latest
```

or with [compose.yaml](compose.yaml): `docker compose up -d`. The image is built
for `linux/amd64` and `linux/arm64` (Raspberry Pi 4 and up).

Open the app and create the account on the first visit. Each device then signs
in with the same username and password; Settings lists the devices and can sign
one out.

**Use HTTPS.** Offline mode and installing the app on a phone need a secure
connection. With Tailscale, for example:

```sh
sudo tailscale serve --bg --https=8444 http://127.0.0.1:8090
```

All data lives in `/data`: `homejot.db` (SQLite) and `backups/`, one copy per
night (the last 7 are kept). Copy the folder to move HomeJot to another machine.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOMEJOT_PORT` | `8080` | Port inside the container |
| `HOMEJOT_DATA_DIR` | `/data` | Database and backups |
| `HOMEJOT_BACKUP_HOUR` | `3` | Hour of the nightly backup, in the container's `TZ` |
| `HOMEJOT_BACKUP_KEEP` | `7` | Nightly backups to keep (0 turns them off) |

## How sync works

Each note is a [Yjs](https://yjs.dev) document, and a small per-user index
document holds the folder tree, note titles, colors and pins. The web app keeps
every document in IndexedDB and edits it there, then sends small updates over
one WebSocket to the server ([Hocuspocus](https://tiptap.dev/docs/hocuspocus)),
which merges them and stores the result in SQLite. Notes with changes the
server has not confirmed are remembered across reloads and sent when the device
is back online. The dot at the bottom of the sidebar always says where things
stand: Synced, Syncing, Offline (n changes waiting) or Can't reach server.

## Develop

Needs Node 26.

```sh
npm install
npm run dev:server   # API and sync on :8080, rebuilds on change
npm run dev:web      # Angular on :4200, proxies /api and /sync to :8080
npm test             # shared, server and web unit tests
npm run build && npm run e2e   # end-to-end tests against the built app
```

| Folder | What |
| --- | --- |
| `shared/` | Note model and sync types used by the server and the apps |
| `server/` | Node server: sign-in, Yjs sync, SQLite, search, backups |
| `web/` | Angular PWA with the TipTap editor |
| `e2e/` | Playwright tests, including two devices editing offline |

Dependabot updates npm packages, the Docker base image, the compose file and
the GitHub Actions weekly, in grouped pull requests.

## License

[MIT](LICENSE)
