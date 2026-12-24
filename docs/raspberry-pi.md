# Install HomeJot on a Raspberry Pi

A step-by-step guide for a Raspberry Pi 4 or 5 running [OpenMediaVault](https://www.openmediavault.org) with its Compose plugin, reached over [Tailscale](https://tailscale.com). Other setups work the same way: HomeJot is one container, and all it needs is a folder for its data and an HTTPS address.

HomeJot is light. It idles at about 20 MB of memory, and the compose file caps it at 256 MB, so it sits comfortably next to apps like Immich and Vaultwarden on a 4 GB Pi.

## 1. Make a shared folder for the data, owned by user 1000

> [!IMPORTANT]
> HomeJot runs as user **1000**, not root, so it can only save notes in a folder that user owns. Skip the `chown` line and HomeJot stops at startup with "can't write to its data folder".

In OpenMediaVault, go to **Storage › Shared Folders**, click **+**, and create a shared folder:

- **Name:** `homejot`
- **File system:** your data drive, not the SD card
- **Relative path:** `homejot/`

Save, then copy its full path from the **Absolute Path** column. It looks like `/srv/dev-disk-by-uuid-1a2b3c4d-…/homejot`. Give it to user 1000:

```bash
sudo chown -R 1000:1000 /srv/dev-disk-by-uuid-<your-drive-id>/homejot
```

> [!WARNING]
> `<your-drive-id>` is a placeholder, not part of the path. Paste the real path from the Absolute Path column. If a path doesn't exist, Docker quietly creates it on the SD card, and your notes end up there instead of on the data drive. `ls /srv` lists the real `dev-disk-by-uuid-…` folders.

**Back it up with the rest of your data.** If you use the Rsnapshot plugin (**Services › Rsnapshot**), add a job with the `homejot` shared folder as the source and your backup shared folder as the target. Rsnapshot then copies the notes and HomeJot's own nightly backups to another place on its schedule.

## 2. Add the compose file

In OpenMediaVault, go to **Services › Compose › Files**, add a new file named `homejot`, and paste in [`compose.yaml`](../compose.yaml). Change the volume line to the Absolute Path from step 1, keeping `:/data` at the end:

```yaml
    volumes:
      - /srv/dev-disk-by-uuid-<your-drive-id>/homejot:/data
```

Set `TZ` to your time zone (for example `America/New_York`) so the nightly backup runs at night.

**Check the port.** The compose file makes HomeJot available on port `8090` of the Pi. If another app already uses it, pick a free port and change only the first number:

```yaml
    ports:
      - "127.0.0.1:8097:8080"   # 8097 on the Pi, 8080 inside the container
```

`sudo ss -ltnp | grep :8090` shows whether something is already using 8090. Remember the port you picked for step 3.

Save, then press **Up**.

Without OpenMediaVault, put `compose.yaml` in a folder and run `docker compose up -d` there.

HomeJot now answers on `http://127.0.0.1:8090` (or the port you picked) on the Pi itself, and nowhere else yet. `curl http://127.0.0.1:8090/api/health` should print `{"ok":true,...}`.

## 3. Give it an HTTPS address

Phones and browsers only let a web app work offline and install over HTTPS. Tailscale Serve gives HomeJot an HTTPS address that only your own devices can reach. Each address uses its own port, so first see which ports are taken:

```bash
tailscale serve status
```

Then pick a free one. `8444` is used here, pointing at the port from step 2:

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
cd /srv/dev-disk-by-uuid-<your-drive-id>/homejot
sudo cp homejot.db homejot.db.before-restore   # just in case
sudo cp backups/homejot-2026-12-12.db homejot.db
sudo rm -f homejot.db-wal homejot.db-shm
sudo chown 1000:1000 homejot.db
docker start homejot
```

Your devices keep their own copy of your notes. When they reconnect, they send back anything they have that the backup doesn't. So a restore brings back a lost or damaged server, but it can't undo a change your devices have already seen. A device that first signed in after the backup was made has to sign in again.

## Forgot your password?

On the Pi, run:

```bash
docker exec -it homejot node main.js reset-password <your-username>
```

It prints a new random password and signs out every device. Sign in with it, then pick your own in **Settings › Account**. This works while HomeJot is running. Devices that are open right now are disconnected the next time HomeJot restarts (`docker restart homejot`), so restart it if you're resetting because a device was lost.

## Troubleshooting

| What you see | What it means |
| --- | --- |
| `HomeJot can't write to its data folder` or `unable to open database file` in the logs | The data folder isn't owned by user 1000. Run `sudo chown -R 1000:1000` on the folder from step 1, then start HomeJot again. |
| Notes vanish after the SD card is replaced, or the data drive's `homejot` folder is empty | The volume path in the compose file didn't match a real folder, so Docker made one on the SD card. Stop HomeJot, copy that folder's contents to the shared folder from step 1, fix the path, run the `chown`, and start it again. |
| `Bind for 127.0.0.1:8090 failed: port is already allocated` | Another app uses that port. Pick another in step 2, and use it in step 3. |
| `Your kernel does not support memory limit capabilities` | Harmless. Raspberry Pi OS turns memory limits off by default, so Docker ignores `mem_limit`; HomeJot still runs and stays small. To turn limits on, add `cgroup_enable=memory cgroup_memory=1` to the end of the line in `/boot/firmware/cmdline.txt` (`/boot/cmdline.txt` on older systems) and restart the Pi. |
| The page loads but the app won't install, or doesn't work offline | It needs the HTTPS address from step 3, not `http://`. |
| A device says it can't reach the server | Check the device is connected to Tailscale, and that `tailscale serve status` on the Pi still lists HomeJot. |
