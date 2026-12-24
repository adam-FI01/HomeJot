# HomeJot

[![CI](https://github.com/adam-FI01/homejot/actions/workflows/ci.yml/badge.svg)](https://github.com/adam-FI01/homejot/actions/workflows/ci.yml)
[![Docker image](https://github.com/adam-FI01/homejot/actions/workflows/docker.yml/badge.svg)](https://github.com/adam-FI01/homejot/actions/workflows/docker.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<p align="center"><strong>Your notes, on your own server, on every device.</strong></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/laptop-dark.png">
  <img src="docs/img/laptop-light.png" alt="HomeJot on a laptop: folders, color labels and hashtags on the left, a list of notes, and a note with a checklist" width="100%">
</picture>

HomeJot is a notes app in the spirit of Apple Notes that you run yourself, on a Raspberry Pi or any computer at home. Your notes stay on your own hardware, and every device you sign in on stays in sync, even if it was offline for a while. There's nothing to set up on each device: open it, sign in, done.

> **Status:** works day to day in the browser, and installs as an app on phones and computers. Desktop apps and an import from Joplin are coming.

## What it does

- **Works like an app, even offline.** Add HomeJot to your home screen or dock. Write on the train or in a dead zone; your changes are sent when you're back online.
- **Sync you don't have to think about.** Edit the same note on two devices, even both offline, and both changes are kept. There are no conflict copies to sort out. A small dot tells you when everything is saved.
- **Folders inside folders.** Keep things tidy with a folder tree as deep as you like.
- **Checklists, headings and tables.** Ticked items move to the bottom. Markdown shortcuts work as you type.
- **Color labels.** Seven colors like the ones in Finder. Rename them, give a note several, and see every note with a color in one tap.
- **Hashtags.** Type `#recipes` anywhere in a note and it shows up in the sidebar.
- **Quick view.** Press Ctrl+K (⌘K on a Mac), type a few letters, and the note is there. Read it, tick a box, press Esc.
- **Search** through every note.
- **Light, dark, or follow your device.** On phone, tablet, laptop and big screens.
- **Undo a delete.** Deleted notes wait 30 days in Recently deleted.
- **Backed up every night.** HomeJot keeps a copy of your notes from each of the last 7 nights.
- **Bring your notes from Joplin.** Import a Joplin export from Settings, notebooks, tags and dates included. See [Moving from Joplin](#moving-from-joplin).

## See it in action

All clips are recorded from the running app with made-up notes.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/gifs/write-a-note.gif" alt="Writing a new note with a checklist on a phone, and ticking an item so it moves to the bottom" width="300"><br><b>Write a note</b><br>The first line is the title. Type <code>[ ]</code> to start a checklist; ticked items sink to the bottom.</td>
    <td align="center" width="50%"><img src="docs/gifs/organize.gif" alt="Adding a folder, showing every red note, then every note tagged #pi, in dark mode on a phone" width="300"><br><b>Folders, colors and hashtags</b><br>Add a folder, tap a color to see every note with it, or tap a hashtag.</td>
  </tr>
  <tr>
    <td align="center" colspan="2"><img src="docs/gifs/quick-view.gif" alt="Pressing Ctrl+K, typing to find a note, previewing it, and opening another one" width="800"><br><b>Quick view</b><br>Ctrl+K, type, and read. Enter opens the note; Esc takes you back to what you were doing.</td>
  </tr>
  <tr>
    <td align="center" colspan="2"><img src="docs/gifs/sync.gif" alt="A laptop and a phone with the same note open. Typing on the laptop appears on the phone. Both go offline, each makes a change, and both changes appear on both once they reconnect" width="850"><br><b>Every device in sync</b><br>Typing on the laptop shows up on the phone. Then both go offline: the phone renames the note and the laptop ticks a box. When they reconnect, both changes are on both.</td>
  </tr>
</table>

## Install

You need a computer that's always on, such as a Raspberry Pi 4 or newer, with [Docker](https://docs.docker.com/get-started/get-docker/). On a Raspberry Pi with OpenMediaVault, follow the [step-by-step Raspberry Pi guide](docs/raspberry-pi.md) instead.

1. Download [`compose.yaml`](compose.yaml) into a folder, make a `data` folder next to it that HomeJot can write to, and start HomeJot:

   ```bash
   mkdir data && sudo chown 1000:1000 data
   docker compose up -d
   ```

2. Give it a secure (HTTPS) address. Phones only allow offline use and installing the app over HTTPS. If you use [Tailscale](https://tailscale.com), one command does it:

   ```bash
   sudo tailscale serve --bg --https=8444 http://127.0.0.1:8090
   ```

   HomeJot uses port 8090 on your computer. If another app already has it, change `8090` in `compose.yaml` and in this command to a free port.

3. Open `https://<your-computer>.<your-tailnet>.ts.net:8444`. The first time, you create your account. On every other device, open the same address and sign in.

To install it as an app: in Safari on an iPhone, tap Share › Add to Home Screen. In Chrome or Edge on a computer, click the install icon in the address bar.

Your notes and the nightly backups are in the `data` folder next to `compose.yaml`. To move HomeJot to another computer, copy that folder.

### Updating

```bash
docker compose pull && docker compose up -d
```

### Backups

Every night HomeJot saves a copy of your notes in `data/backups` and keeps the last 7. To bring one back, see [restoring a backup](docs/raspberry-pi.md#backups).

## Moving from Joplin

1. In the Joplin desktop app, choose **File › Export all › JEX - Joplin Export File** and save the file. If you use
   Joplin's end-to-end encryption, let Joplin finish decrypting everything first, or those notes are left out.
2. In HomeJot, open **Settings › Import from Joplin** and choose that `.jex` file.
3. HomeJot shows what will come across: how many notes and folders are new, how many tags, and which notes won't come
   across exactly and why. Nothing is saved yet. Press **Import**.

What comes across:

- Notebooks and sub-notebooks become folders, at any depth. Notes outside any notebook go into Notes.
- Tags become hashtags on the last line of each note (`home ideas` becomes `#home-ideas`).
- Checklists, headings, bold, italic, strikethrough, links, code, quotes and tables.
- Created and updated dates. Links between notes point at the imported notes.
- Pictures and attachments show as a placeholder such as *[Picture not imported: photo.png]*, because HomeJot can't
  store attachments yet.
- Left out, and listed in the preview: notes in Joplin's trash, conflict copies, and encrypted notes.

You can import again at any time, for example after a few more weeks of using Joplin alongside HomeJot: notes that were
imported before are left as they are, and only new ones are added. A note changed in Joplin after it was imported is
not updated.

A Markdown export (**File › Export all › MD - Markdown** or **MD - Markdown + Front Matter**) works too: choose
**Choose Markdown folder** and pick the exported folder. JEX keeps more, so use it when you can.

## Roadmap

- [x] Web app and server: folders, rich text, colors, hashtags, quick view, search, backups
- [ ] First release
- [ ] Desktop apps for Mac, Windows and Linux
- [x] Import from Joplin

## For developers

Settings, the tech stack, how sync works, the development setup, the API, and how branches and releases work are in [docs/technical.md](docs/technical.md).

## License

[MIT](LICENSE)
