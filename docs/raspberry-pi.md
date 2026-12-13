# Install HomeJot on a Raspberry Pi

A step-by-step guide for a Raspberry Pi 4 or 5 running [OpenMediaVault](https://www.openmediavault.org) with its Compose plugin, reached over [Tailscale](https://tailscale.com). Other setups work the same way: HomeJot is one container, and all it needs is a folder for its data and an HTTPS address.

HomeJot is light. It idles at about 20 MB of memory, and the compose file caps it at 256 MB, so it sits comfortably next to apps like Immich and Vaultwarden on a 4 GB Pi.

## 1. Make a folder for the data

Create a folder for HomeJot inside the shared folder where your apps keep their data (often called `appdata`), and let HomeJot write to it. HomeJot runs as user 1000, not root:

```bash
sudo mkdir -p /srv/dev-disk-by-uuid-XXXX/appdata/homejot
sudo chown 1000:1000 /srv/dev-disk-by-uuid-XXXX/appdata/homejot
```

Replace the path with your own. **Storage › Shared Folders** in OpenMediaVault shows where each shared folder lives.

## 2. Add the compose file

In OpenMediaVault, go to **Services › Compose › Files**, add a new file named `homejot`, and paste in [`compose.yaml`](../compose.yaml). Change the volume line to the folder from step 1:

```yaml
    volumes:
      - /srv/dev-disk-by-uuid-XXXX/appdata/homejot:/data
```

Set `TZ` to your time zone (for example `America/New_York`) so the nightly backup runs at night. Save, then press **Up**.

Without OpenMediaVault, put `compose.yaml` in a folder and run `docker compose up -d` there.

HomeJot now answers on `http://127.0.0.1:8090` on the Pi itself, and nowhere else yet.

## 3. Give it an HTTPS address

Phones and browsers only let a web app work offline and install over HTTPS. Tailscale Serve gives HomeJot an HTTPS address that only your own devices can reach. Each address uses its own port, so first see which ports are taken:

```bash
tailscale serve status
```

Then pick a free one. `8444` is used here:

```bash
sudo tailscale serve --bg --https=8444 http://127.0.0.1:8090
```

HomeJot is now at `https://<pi-name>.<your-tailnet>.ts.net:8444`. Tailscale keeps this setting after a restart.

## 4. Create your account and sign in everywhere

Open the address. The first visit asks you to create the account. On each other device, open the same address and sign in with the same username and password.

To install it as an app:

| Device | How |
| --- | --- |
| iPhone or iPad | In Safari, tap Share › **Add to Home Screen** |
| Mac | In Safari, **File › Add to Dock**; in Chrome or Edge, click the install icon in the address bar |
| Windows | In Edge or Chrome, click the install icon in the address bar |
| Android | In Chrome, tap ⋮ › **Install app** |

**Settings** lists every signed-in device and can sign one out.

## Updating

In OpenMediaVault, open the `homejot` file under **Services › Compose › Files** and press **Pull**, then **Up**. From a terminal:

```bash
docker compose pull && docker compose up -d
```

Your notes stay in the data folder. To stay on one version, change `:latest` in the compose file to a version such as `:1.0`.

## Backups

Every night after 3 AM, HomeJot saves a copy of everything to `backups/` in its data folder and keeps the last 7. Change this with `HOMEJOT_BACKUP_HOUR` and `HOMEJOT_BACKUP_KEEP`; see the [settings](technical.md#settings). Those copies sit on the same disk as everything else, so include the data folder in whatever copies your Pi's files somewhere else.

To restore one, stop HomeJot, put the backup in place of `homejot.db`, and start it again:

```bash
docker stop homejot
cd /srv/dev-disk-by-uuid-XXXX/appdata/homejot
sudo cp homejot.db homejot.db.before-restore   # just in case
sudo cp backups/homejot-2026-12-12.db homejot.db
sudo rm -f homejot.db-wal homejot.db-shm
sudo chown 1000:1000 homejot.db
docker start homejot
```

Your devices keep their own copy of your notes. When they reconnect, they send back anything they have that the backup doesn't. So a restore brings back a lost or damaged server, but it can't undo a change your devices have already seen. A device that first signed in after the backup was made has to sign in again.
