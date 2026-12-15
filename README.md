# Distit

A self-hosted drawing app built on [Excalidraw](https://github.com/excalidraw/excalidraw) that autosaves to your own disk. Each drawing is a `.excalidraw` file in the `drawings/` folder (or a subfolder of it), written automatically about one second after every change.

## Run

- **Windows**: double-click `start.bat`.
- **macOS**: double-click `start.command` (the first time, right-click it and choose Open, because macOS blocks scripts downloaded from the internet). Or run `./start.sh` in Terminal.
- **Linux**: run `./start.sh` in a terminal.

The first run installs packages and builds the app, then opens `http://localhost:5180` in your browser. Keep the window open while you draw; closing it stops the server.

Or from a terminal:

```bash
git clone https://github.com/dpvinh30092005/distit.git
cd distit
npm install
npm run build
npm start
```

Requires Node.js 20.19+ or 22.12+.

## Deploy to a server

Run Distit on a small Linux server so several people can use it from anywhere, each with their own account. On a server it has:

- **Accounts**: sign in with Google or with an email and password. Anyone can sign up; the first account created becomes the admin.
- **Private drawings**: each person sees and edits only their own drawings, folders, library and version history.
- **Users page**: admins open it from the user menu in the sidebar to manage accounts.

The scripts target Ubuntu 24.04 (for example an Oracle Cloud free VM with 1 GB RAM). [Caddy](https://caddyserver.com) serves HTTPS with a free Let's Encrypt certificate and passes requests to Distit, which listens only on `127.0.0.1:5180`. The app is built on your computer and uploaded, because a 1 GB server is too small to build it.

### One-time setup

1. **DNS**: add an A record for your domain (e.g. `distit.example.com`) pointing at the server's public IP.
2. **Cloud firewall**: allow inbound TCP 80 and 443. On Oracle Cloud: Networking → Virtual cloud networks → your VCN → Security Lists → Default → Add Ingress Rules, source `0.0.0.0/0`, ports `80` and `443`. (The firewall inside the VM is opened by the setup script.)
3. **`.deploy.env`** at the repo root (it is gitignored, never commit it):

   ```bash
   DEPLOY_HOST=ubuntu@<server IP>
   DEPLOY_KEY=<path to your ssh private key>   # optional; D:/keys/server.key style paths work on Windows
   DEPLOY_DOMAIN=distit.example.com
   ```

4. **Set up the server** (Git Bash on Windows, or a terminal on macOS/Linux, from the repo root):

   ```bash
   scripts/deploy.sh --setup
   ```

   This uploads `deploy/` and runs `deploy/setup-server.sh`, which adds a 2 GB swapfile, installs Node.js 24 and Caddy, turns on automatic security updates, creates the `distit` system user, the `distit` systemd service, `/etc/caddy/Caddyfile` and `/etc/distit/distit.env`, and opens ports 80/443. Running it again is safe; it never overwrites `distit.env`.
5. **Settings**: optionally edit them on the server with `sudo nano /etc/distit/distit.env` (see the table below, and Google sign-in below).
6. **Deploy**:

   ```bash
   scripts/deploy.sh
   ```

   Open `https://<your domain>` and create the first account: it becomes the admin.

### Google sign-in (optional)

1. In [Google Cloud Console](https://console.cloud.google.com), pick or create a project, then go to APIs & Services → OAuth consent screen and fill it in (External, app name, your email).
2. APIs & Services → Credentials → Create credentials → OAuth client ID. Application type: **Web application**. Authorized redirect URI: `https://<your domain>/auth/google/callback`.
3. Put the client ID and secret in `/etc/distit/distit.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then run `sudo systemctl restart distit`.

Without them, the sign-in page offers email and password only.

### Server settings (`/etc/distit/distit.env`)

| Variable | Value on the server | Meaning |
|---|---|---|
| `AUTH` | `1` | Turns on accounts. Without it Distit runs in the local single-user mode described above |
| `PUBLIC_URL` | `https://<your domain>` | The address people use; needed for Google sign-in and secure cookies |
| `DATA_DIR` | `/var/lib/distit` | Where accounts and everyone's drawings are stored |
| `HOST` | `127.0.0.1` | Keep it local; Caddy is the only way in |
| `PORT` | `5180` | Must match `deploy/Caddyfile` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Google sign-in, see above |
| `USER_QUOTA_MB` | `500` | Storage limit per user |
| `KEEP_VERSIONS` | `50` | Older versions kept per drawing; `0` turns version history off |

Run `sudo systemctl restart distit` after changing anything.

### Data and backups

Everything people create lives in `/var/lib/distit` (the code in `/opt/distit` can be replaced at any time). To back it up, copy that folder off the server, e.g. from your computer:

```bash
ssh ubuntu@<server IP> "sudo tar -czf - --exclude=distit/cache -C /var/lib distit" > distit-backup-$(date +%F).tar.gz
```

To restore, stop the service (`sudo systemctl stop distit`), extract the archive into `/var/lib`, run `sudo chown -R distit:distit /var/lib/distit` and start it again. `/var/lib/distit/cache` only holds the background-removal model, which is downloaded again when needed.

### Updating

Commit your changes, then run `scripts/deploy.sh` again. It builds locally, uploads a new release to `/opt/distit/releases/<time>-<commit>/`, installs packages there, switches `/opt/distit/current` to it and restarts the service. If the server does not answer within about 20 seconds it switches back to the previous release. The last 5 releases are kept. `--dirty` deploys uncommitted changes; `--pack-only` only builds and lists what would be uploaded.

### Logs

```bash
ssh ubuntu@<server IP>
journalctl -u distit -f          # Distit
journalctl -u caddy -f           # HTTPS and certificates
sudo systemctl status distit
```

## Features

- **Autosave**: the top-right corner shows `Saved hh:mm:ss`. `Ctrl+S` saves immediately.
- **Multiple drawings**: listed in the left sidebar. `+ New` creates one; click to open; double-click or ✎ to rename.
- **Folders**: nest them as deep as you like (up to 10 levels). The folder button next to `+ New` adds one at the top level; the `⋯` button (or right-click) on a folder adds a drawing or a subfolder inside it, renames it or deletes it. Drag drawings and folders onto a folder to move them, or onto empty space in the list to move them to the top level. Folders are real folders under `drawings/`, so you can also organise them in File Explorer and reload the page.
- **Delete** (✕ on a drawing, `Move to trash` on a folder): it is moved to `drawings/.trash/`, keeping its folder path, not erased. To restore it, move it back into `drawings/` and remove the timestamp from its name.
- **Search**: the box above the list searches drawing names and all the text inside every drawing. Accents and case do not matter (`trao doi` finds `trao đổi`). Click a result to open the drawing at that text.
- **Contents**: the list button (top right) opens a table of contents for the drawing, like the Navigation pane in Word. Select a heading, a shape, a group or a frame and click `+ Add selection`; `Add all frames` adds every frame at once. Click a section to fly to it; the section you are looking at is highlighted as you move around. Sections have up to 3 levels, numbered `1`, `1.1`, `1.1.1`. Drag a section onto the middle of another to make it a subsection, or between two sections to put it there; drag a section left or right without moving it up or down to take it out of its parent or put it back in, which also works for the last subsection. A section moves with its subsections. On a touch screen, hold a section for half a second, then drag. From the keyboard, `Alt+↑` `Alt+↓` reorder and `Alt+←` `Alt+→` change the level. Subsections start folded each time the panel opens: the arrow next to a section unfolds it (or `→` / `←` from the keyboard), and the button at the top unfolds or folds them all. **+ Chapter** adds a chapter: a heading that lives only in the contents, with a name and an optional short description, and nothing on the drawing. New sections always start at the top level, outside every chapter; drag them onto a chapter to put them in it. Sections in a chapter are numbered from 1 again; clicking a chapter goes to its first section. Like a file tree in an editor, Shift+click selects a range of sections, Ctrl+click (⌘+click) adds or removes one, and Shift+↑/↓ extends the selection. Drag the selection to move it together, or press Delete to remove it from the contents. A section is named after the largest text in it and follows that text when you edit it; double-click or `F2` gives it a name of its own (clear the name to go back). The contents are saved inside the drawing, follow the shapes when you move them, disappear when you delete them and come back with `Ctrl+Z`.
- **Slides**: the slides button (top right) opens the slides panel. Select some shapes and click `+ Add slide`; each slide is an Excalidraw frame, so frames you already have are slides too. Drag slides or use the arrows to reorder them; ✕ removes the slide and keeps the shapes. A drawing without frames is one slide.
- **Present**: `▶ Present` shows the slides full screen. `→`/`Space`/click goes forward, `←`/right-click goes back, `Home`/`End` jump, `L` is a laser pointer, `B` blanks the screen, `Esc` ends. Links are clickable and YouTube/Vimeo videos play on the slide (videos need an internet connection).
- **Export to PDF or PowerPoint**: the buttons at the bottom of the slides panel. The files are made in the browser, nothing is uploaded. Each slide is an image with its links still clickable, so the text cannot be edited in PowerPoint.
- **Version history**: click `Saved` (top right) to preview and restore older versions of a drawing. One is kept about every 5 minutes while you draw: all of them for 24 hours, then one a day, up to 50 per drawing. Restoring keeps the current drawing as a version first. They are compressed files in `drawings/.versions/` and follow the drawing when it is renamed, moved or deleted.
- **Sharper images**: images are kept at up to 4096 px and 20 MB each (stock Excalidraw: 1440 px and 4 MB), also through `scripts/patch-excalidraw.mjs`. Drawings with many large photos get larger files.
- **Shape library**: stored in `drawings/library.excalidrawlib` and shared by every drawing. Images can be added to it too; their data is kept in `drawings/library-files/`. Stock Excalidraw blocks images in the library, so `scripts/patch-excalidraw.mjs` patches it (runs automatically after `npm install` and before `npm run build`).
- **Public libraries**: open the Library panel (book icon) and click `Browse libraries` to visit libraries.excalidraw.com. Click `Add to Excalidraw` on any library and it is downloaded into the shared library file above. Needs an internet connection.
- **Highlighter**: click the marker button in the top-right corner to draw even, translucent strokes. The panel below it sets the color, the stroke size and the opacity, and remembers them. Size is measured on screen at the current zoom, so a 12px stroke looks 12px whether you are at 100% or 350%. Switching to any other tool turns it off and restores your normal pen.
- **Screen capture**: the capture button (top right) asks the browser for a screen, window or tab, then lets you drag over the part to keep; it is inserted in the middle of the view. Nothing is uploaded.
- **Video snapshot**: click the camera button in the bar under a selected video (or on the pinned box). It grabs the frame currently shown and puts it next to the video, stacking later snapshots below earlier ones; the video stays selected so you can take more. YouTube videos come from another site, so each snapshot asks you to let the page see this tab; sharing stops as soon as the frame is taken, so nothing keeps running in the background and slowing the app down. Selecting or dragging a video does not open the style panel.
- **Video controls**: select an embedded video and one bar appears under it: play/pause, volume, subtitles, snapshot, pin and show as link. The bar stays inside the canvas and hides when the video is scrolled out of view. Play, volume and subtitles are for YouTube videos; they talk to YouTube's player directly, so no screen sharing is needed.
- **Pin a video**: click the pin in the bar under a video. The video moves into a floating box that stays put on the page while you scroll, zoom and draw, so you can watch and take notes at the same time. The box has the same controls as the bar (which shrinks to `Unpin` meanwhile) and shows them only while the mouse is over it. Drag its bar to move the box and its bottom-right corner to resize it; the place and size are remembered. Position, volume and playing/paused carry over both when you pin and when you unpin. Deleting the video or turning it into a link closes the box.
- **Video or link**: click the link button in the bar to shrink a video to a one-line link; select that link and click `Show as video` to get the video back at the same size. Any text with a YouTube or Vimeo link can be turned into a video the same way.
- **Video subtitles**: the `CC` button turns subtitles on or off; the arrow next to it picks a language to translate them into and the text size. It uses YouTube's own captions and automatic translation, shown inside the video; the choice applies to every video and is remembered. Text color and background are set in the video's own gear menu (Subtitles/CC → Options). Videos without captions cannot be subtitled. No screen sharing is needed.
- **Crop images**: select one image and click the crop button (top right), or double-click the image, then drag its corners. The original is kept, so you can crop again or undo.
- **Style panel**: the panel button next to the menu button (top left, right above the panel) hides or shows Excalidraw's left style panel; the choice is remembered. The button only appears when there is something to style (a selected shape or a drawing tool).
- **Hide the toolbar**: the button next to undo/redo hides or shows the drawing toolbar at the top, for more room to draw. Keyboard shortcuts (`R` rectangle, `P` pen, `V` select…) still work while it is hidden; the choice is remembered.
- **Remembers the view**: each drawing reopens at the scroll position and zoom you left it at, including after a page reload.
- **Background removal**: select one or more images and click the background-removal button (magic wand, top right). It runs entirely in the browser, so images never leave your machine; `Ctrl+Z` restores the original. The first run downloads the model (about 100 MB, cached in `.cache/`); after that it works offline. Uses [@imgly/background-removal](https://github.com/imgly/background-removal-js), licensed AGPL-3.0: free for personal use, but if you run this app as a service for other people you must publish its source code.
- **Compatible with excalidraw.com**: `.excalidraw` files open there and vice versa. Copy a file into `drawings/` and reload the page.

## iPad and iPhone

The server runs on a Windows, macOS or Linux computer; an iPad or iPhone on the same Wi-Fi uses it in Safari. Start the server with `HOST=0.0.0.0` (`set HOST=0.0.0.0` before `start.bat` on Windows, `HOST=0.0.0.0 ./start.sh` on macOS and Linux), then open `http://<the computer's IP>:5180` on the device. Anyone on that network can then edit your drawings.

On a touch screen the rename and delete buttons in the list are always shown, and while presenting, tapping the left third of the screen goes back a slide and tapping anywhere else goes forward. Screen capture and video snapshots are hidden on iPad and iPhone, because Safari there cannot share the screen. Background removal works but needs a lot of memory and may fail on older devices. Moving drawings by dragging them in the list may not work on iPhone.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5180` | Server port |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to allow other machines on your LAN |
| `DRAWINGS_DIR` | `./drawings` | Where drawings are stored (e.g. point it at OneDrive for backups) |
| `KEEP_VERSIONS` | `50` | How many older versions to keep per drawing; `0` turns version history off |

Run this way, there is no login. With `HOST=0.0.0.0`, anyone on your network can view and edit your drawings. For accounts, see [Deploy to a server](#deploy-to-a-server).

## Development

Run `npm run dev:server` and `npm run dev` in two terminals, then open `http://localhost:5173`. Run `npm run build` again when you are done.
