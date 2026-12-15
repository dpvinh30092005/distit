# Distit

A drawing and note-taking app built on [Excalidraw](https://github.com/excalidraw/excalidraw). Run it on your own computer and every drawing autosaves as a `.excalidraw` file on your disk, or run it on a server so several people can sign in and keep their own private drawings.

Running instance: <https://distit.dpvinh.store>

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [User guide](#user-guide)
- [Deploy to a server](#deploy-to-a-server)
- [Development](#development)
- [Third-party licenses](#third-party-licenses)

## Features

- **Autosave to plain files**: each drawing is a `.excalidraw` file, saved about a second after every change, compatible with excalidraw.com.
- **Drawings and folders**: a sidebar with nested folders, drag-and-drop, trash, and full-text search inside every drawing.
- **Version history**: preview and restore earlier versions of a drawing.
- **Table of contents**: sections, subsections and chapters that fly you around a large drawing.
- **Slides**: turn frames into slides, present them full screen, export to PDF or PowerPoint.
- **Video**: embedded YouTube and Vimeo videos with playback controls, subtitles with translation, a floating pinned player and frame snapshots.
- **Images**: crop, background removal in the browser, screen capture, sharper images than stock Excalidraw.
- **Shared shape library**: images allowed, plus the public libraries from libraries.excalidraw.com.
- **Accounts on a server**: sign in with Google or email and password, private drawings per person, an admin page to manage users.
- **Guest mode**: use it on a server without an account; drawings stay in your browser.
- **Windows, macOS, Linux, iPad and iPhone**.

## Quick start

### Requirements

- [Node.js](https://nodejs.org) 20.19+ or 22.12+
- A recent Chrome, Edge, Firefox or Safari

### Run on your computer

- **Windows**: double-click `start.bat`.
- **macOS**: double-click `start.command`. The first time, right-click it and choose Open, because macOS blocks scripts downloaded from the internet. Or run `./start.sh` in Terminal.
- **Linux**: run `./start.sh` in a terminal.

The first run installs packages and builds the app, then opens <http://localhost:5180>. Keep the window open while you draw; closing it stops the server.

Or from a terminal:

```bash
git clone https://github.com/dpvinh30092005/distit.git
cd distit
npm install
npm run build
npm start
```

Run this way there is no login: whoever can reach the port can edit the drawings. For accounts, see [Deploy to a server](#deploy-to-a-server).

### Use it from an iPad or iPhone

The server runs on a Windows, macOS or Linux computer; an iPad or iPhone on the same Wi-Fi uses it in Safari.

1. Start the server with `HOST=0.0.0.0`: `set HOST=0.0.0.0` before `start.bat` on Windows, `HOST=0.0.0.0 ./start.sh` on macOS and Linux.
2. Open `http://<the computer's IP>:5180` on the device.

Anyone on that network can then edit your drawings.

On a touch screen, the rename and delete buttons in the list are always shown. While presenting, tapping the left third of the screen goes back a slide and tapping anywhere else goes forward. Screen capture and video snapshots are hidden, because Safari on iPad and iPhone cannot share the screen. Background removal needs a lot of memory and may fail on older devices. Dragging drawings in the list may not work on iPhone.

## Configuration

Set these environment variables before starting the server.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5180` | Server port |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets other machines on your network connect |
| `DRAWINGS_DIR` | `./drawings` | Where drawings are stored, for example a OneDrive folder for backups |
| `KEEP_VERSIONS` | `50` | Older versions kept per drawing; `0` turns version history off |

Accounts mode adds more settings, listed under [Server settings](#server-settings).

## User guide

### Drawings and folders

- **Autosave**: the top-right corner shows `Saved hh:mm:ss`. `Ctrl+S` saves immediately.
- **Drawings**: listed in the left sidebar. `+ New` creates one; click to open; double-click or ✎ to rename.
- **Folders**: up to 10 levels deep. The folder button next to `+ New` adds one at the top level. The `⋯` button (or right-click) on a folder adds a drawing or subfolder inside it, renames it or deletes it. Drag drawings and folders onto a folder to move them, or onto empty space to move them to the top level. In local mode they are real folders under `drawings/`, so you can also organise them in your file manager and reload the page.
- **Delete**: ✕ on a drawing, `Move to trash` on a folder. It moves to `drawings/.trash/` with its folder path, not erased. To restore it, move it back into `drawings/` and remove the timestamp from its name.
- **Search**: the box above the list searches drawing names and all the text inside every drawing. Accents and case are ignored (`trao doi` finds `trao đổi`). Click a result to open the drawing at that text.
- **Version history**: click `Saved` (top right) to preview and restore older versions. One is kept about every 5 minutes while you draw: all of them for 24 hours, then one a day, up to 50 per drawing. Restoring keeps the current drawing as a version first. Versions are compressed files in `drawings/.versions/` and follow the drawing when it is renamed, moved or deleted.
- **Remembers the view**: each drawing reopens at the scroll position and zoom you left it at.
- **Compatible with excalidraw.com**: `.excalidraw` files open there and vice versa. Copy a file into `drawings/` and reload the page.

### Table of contents

The list button (top right) opens a table of contents for the drawing, like the Navigation pane in Word.

- **Add sections**: select a heading, shape, group or frame and click `+ Add selection`, or click `Add all frames`. New sections always start at the top level, outside every chapter.
- **Navigate**: click a section to fly to it. The section in view is highlighted as you move around.
- **Levels**: up to 3, numbered `1`, `1.1`, `1.1.1`. Subsections start folded each time the panel opens; the arrow next to a section unfolds it, and the button at the top unfolds or folds them all.
- **Reorder and nest**: drag a section onto the middle of another to make it a subsection, or between two sections to put it there. Drag it left or right without moving it up or down to take it out of its parent or put it back in. A section moves with its subsections. On a touch screen, hold for half a second, then drag.
- **Chapters**: `+ Chapter` adds a heading that lives only in the contents, with a name and an optional short description. Drag sections onto a chapter to put them in it; they are numbered from 1 again inside it. Clicking a chapter goes to its first section.
- **Select several**: Shift+click selects a range, Ctrl+click (⌘+click) adds or removes one, Shift+↑/↓ extends the selection. Drag the selection to move it together, or press Delete to remove it from the contents.
- **Names**: a section is named after the largest text in it and follows that text when you edit it. Double-click or `F2` gives it a name of its own; clear the name to go back.
- **Keyboard**: `Alt+↑` `Alt+↓` reorder, `Alt+←` `Alt+→` change the level, `→` `←` unfold and fold.

The contents are saved inside the drawing, follow the shapes when you move them, disappear when you delete them and come back with `Ctrl+Z`.

### Slides and presenting

- **Slides**: the slides button (top right) opens the slides panel. Select some shapes and click `+ Add slide`. Each slide is an Excalidraw frame, so frames you already have are slides too. Drag slides or use the arrows to reorder them; ✕ removes the slide and keeps the shapes. A drawing without frames is one slide.
- **Present**: `▶ Present` shows the slides full screen.

  | Key | Action |
  |---|---|
  | `→` `Space` click | Next |
  | `←` right-click | Previous |
  | `Home` `End` | First, last |
  | `L` | Laser pointer |
  | `B` | Blank the screen |
  | `Esc` | End |

  Links are clickable and YouTube or Vimeo videos play on the slide (they need an internet connection).
- **Export to PDF or PowerPoint**: the buttons at the bottom of the slides panel. Files are made in the browser; nothing is uploaded. Each slide is an image with its links still clickable, so the text cannot be edited in PowerPoint.

### Video

- **Controls**: select an embedded video and a bar appears under it: play/pause, volume, subtitles, snapshot, pin and show as link. The bar stays inside the canvas and hides when the video is scrolled out of view. Play, volume and subtitles work for YouTube videos.
- **Subtitles**: `CC` turns them on or off; the arrow next to it picks a language to translate into and the text size. It uses YouTube's own captions and automatic translation, and the choice applies to every video. Text color and background are set in the video's own gear menu (Subtitles/CC → Options). Videos without captions cannot be subtitled.
- **Pin**: the pin button moves the video into a floating box that stays put while you scroll, zoom and draw. Drag its bar to move it and its bottom-right corner to resize it; the place and size are remembered. Position, volume and playing/paused carry over when you pin and unpin. Deleting the video or turning it into a link closes the box.
- **Snapshot**: the camera button grabs the current frame and puts it next to the video, stacking later snapshots below earlier ones. YouTube videos come from another site, so each snapshot asks you to let the page see this tab; sharing stops as soon as the frame is taken.
- **Video or link**: the link button shrinks a video to a one-line link; select the link and click `Show as video` to get it back at the same size. Any text with a YouTube or Vimeo link can be turned into a video the same way.

### Images

- **Crop**: select one image and click the crop button (top right), or double-click the image, then drag its corners. The original is kept, so you can crop again or undo.
- **Background removal**: select one or more images and click the magic wand (top right). It runs entirely in the browser, so images never leave your machine; `Ctrl+Z` restores the original. The first run downloads a model of about 100 MB, cached in `.cache/`; after that it works offline.
- **Screen capture**: the capture button (top right) asks the browser for a screen, window or tab, then lets you drag over the part to keep. It is inserted in the middle of the view; nothing is uploaded.
- **Sharper images**: images are kept at up to 4096 px and 20 MB each, instead of Excalidraw's 1440 px and 4 MB. Drawings with many large photos get larger files.

### Drawing tools

- **Highlighter**: the marker button (top right) draws even, translucent strokes. The panel below it sets color, size and opacity and remembers them. Size is measured on screen, so a 12 px stroke looks 12 px at any zoom. Switching to any other tool restores your normal pen.
- **Style panel**: the button next to the menu button (top left) hides or shows Excalidraw's style panel. It only appears when there is something to style.
- **Hide the toolbar**: the button next to undo/redo hides the drawing toolbar for more room. Shortcuts such as `R` rectangle, `P` pen and `V` select still work.

### Shape library

- Stored in `drawings/library.excalidrawlib` and shared by every drawing. Images can be added to it; their data is kept in `drawings/library-files/`.
- Open the Library panel (book icon) and click `Browse libraries` to visit libraries.excalidraw.com. `Add to Excalidraw` on any library downloads it into your shared library. Needs an internet connection.

## Deploy to a server

Run Distit on a small Linux server so several people can use it from anywhere, each with their own account:

- **Accounts**: sign in with Google or with email and password. Anyone can sign up; the first account created becomes the admin.
- **Private drawings**: each person sees and edits only their own drawings, folders, library and version history, up to a storage limit.
- **Users page**: admins open it from the user menu in the sidebar to disable, promote or delete accounts. A deleted account's drawings are moved aside, not erased.
- **Guest mode**: people can also use it without an account (see [Guest mode](#guest-mode)).
- **Search engines and link previews**: the sign-in page has a title, description, canonical link and Open Graph tags with a preview image, all pointing at `PUBLIC_URL`. The server also serves `robots.txt` (which keeps `/api/` and `/auth/` out of search engines) and `sitemap.xml`.

### How it fits together

```text
Browser ──HTTPS──▶ Caddy (:443, Let's Encrypt) ──▶ Distit (127.0.0.1:5180, systemd) ──▶ /var/lib/distit
```

The scripts target Ubuntu 24.04, for example an Oracle Cloud free VM with 1 GB RAM. The app is built on your computer and uploaded, because a 1 GB server is too small to build it.

### One-time setup

1. **DNS**: add an A record for your domain (for example `distit.example.com`) pointing at the server's public IP.
2. **Cloud firewall**: allow inbound TCP 80 and 443. On Oracle Cloud: Networking → Virtual cloud networks → your VCN → Security → Default Security List → Add Ingress Rules, with source CIDR `0.0.0.0/0`, protocol TCP, and `80` (then `443`) as the **destination** port range. Leave the source port range empty. The firewall inside the VM is opened by the setup script.
3. **`.deploy.env`** at the repo root. It is gitignored; never commit it.

   ```bash
   DEPLOY_HOST=ubuntu@<server IP>
   DEPLOY_KEY=<path to your SSH private key>   # optional; D:/keys/server.key style paths work on Windows
   DEPLOY_DOMAIN=distit.example.com
   ```

4. **Set up the server** from the repo root (Git Bash on Windows, a terminal on macOS or Linux):

   ```bash
   scripts/deploy.sh --setup
   ```

   This uploads `deploy/` and runs `deploy/setup-server.sh`, which adds a 2 GB swapfile, installs Node.js 24 and Caddy, turns on automatic security updates, creates the `distit` system user and service, writes `/etc/caddy/Caddyfile` and `/etc/distit/distit.env`, and opens ports 80 and 443. Running it again is safe; it never overwrites `distit.env`.
5. **Settings**: optionally edit `/etc/distit/distit.env` on the server (see [Server settings](#server-settings) and [Google sign-in](#google-sign-in)).
6. **Deploy**:

   ```bash
   scripts/deploy.sh
   ```

   Open `https://<your domain>` and create the first account: it becomes the admin.

### Google sign-in

Optional. Without it, the sign-in page offers email and password only.

1. In [Google Cloud Console](https://console.cloud.google.com), create a project, then open **Google Auth Platform**.
2. **Branding**: app name, support email, and links to `https://<your domain>` and `https://<your domain>/privacy`. Add your domain under authorized domains.
3. **Audience**: External, then **Publish app** so any Google account can sign in. Distit only asks for basic profile and email, so no verification is needed.
4. **Clients** → Create client → **Web application**, with authorized JavaScript origin `https://<your domain>` and redirect URI `https://<your domain>/auth/google/callback`.
5. Put the client ID and secret in `/etc/distit/distit.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then run `sudo systemctl restart distit`.

### Guest mode

The sign-in card has a **Use without an account** button. Guests get the whole app, but their drawings, folders, version history and shape library are stored in the browser (IndexedDB), not on the server; only the check for which mode the site runs in reaches the server. The browser remembers the choice, so the next visit opens straight into guest mode. Signing in always takes priority.

- The sidebar shows **Guest · This browser only**. Its menu has **Sign in or create an account**.
- Guest drawings are not copied to an account when you sign in. They stay in the browser and come back when you choose guest mode again.
- Clearing site data, using a private window or switching browsers loses them. To keep drawings safe or use them on several devices, create an account.

### Server settings

In `/etc/distit/distit.env`. Run `sudo systemctl restart distit` after changing anything.

| Variable | Value on the server | Meaning |
|---|---|---|
| `AUTH` | `1` | Turns on accounts; without it Distit runs in local single-user mode |
| `PUBLIC_URL` | `https://<your domain>` | The address people use; needed for Google sign-in and secure cookies |
| `DATA_DIR` | `/var/lib/distit` | Where accounts and everyone's drawings are stored |
| `HOST` | `127.0.0.1` | Keep it local; Caddy is the only way in |
| `PORT` | `5180` | Must match `deploy/Caddyfile` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | empty | Google sign-in, see above |
| `USER_QUOTA_MB` | `500` | Storage limit per user, including trash and version history |
| `KEEP_VERSIONS` | `50` | Older versions kept per drawing; `0` turns version history off |

### Updating

Commit your changes, then run `scripts/deploy.sh` again. It builds locally, uploads a new release to `/opt/distit/releases/<time>-<commit>/`, installs packages there, switches `/opt/distit/current` to it and restarts the service. If the server does not answer within about 20 seconds, it switches back to the previous release. The last 5 releases are kept.

| Flag | Effect |
|---|---|
| `--setup` | Set up the server (first time) |
| `--skip-build` | Upload the existing `dist/` without building again |
| `--dirty` | Allow uncommitted changes |
| `--pack-only` | Only build and list what would be uploaded |

### Data and backups

Everything people create lives in `/var/lib/distit`; the code in `/opt/distit` can be replaced at any time. To back it up, copy that folder off the server, for example from your computer:

```bash
ssh ubuntu@<server IP> "sudo tar -czf - --exclude=distit/cache -C /var/lib distit" > distit-backup-$(date +%F).tar.gz
```

To restore, stop the service (`sudo systemctl stop distit`), extract the archive into `/var/lib`, run `sudo chown -R distit:distit /var/lib/distit` and start it again. `/var/lib/distit/cache` only holds the background-removal model, which is downloaded again when needed.

### Logs

```bash
ssh ubuntu@<server IP>
journalctl -u distit -f          # Distit
journalctl -u caddy -f           # HTTPS and certificates
sudo systemctl status distit
```

### Security notes

- Passwords are hashed with scrypt; sessions are random tokens in an HttpOnly, SameSite=Lax, Secure cookie, and only their hashes are stored.
- Sign-in is limited to 10 tries per 15 minutes per IP and per email; sign-up to 5 per hour per IP.
- Requests that change data must come from the site's own origin.
- Every API request is limited to the signed-in person's own folder. Drawing and folder names are checked so they cannot reach outside it (no `..`, backslashes, absolute paths or names starting with a dot).
- Admin routes are refused for anyone who is not an admin. Disabling an account signs it out everywhere.
- Other sites cannot show Distit inside a frame (`X-Frame-Options: DENY` and `frame-ancestors 'none'`), which blocks clickjacking.
- Sign-up does not verify email addresses. Accounts can be disabled from the Users page.

## Development

```bash
npm install
npm run dev:server   # API on http://localhost:5180, restarts on change
npm run dev          # Vite on http://localhost:5173
```

Open <http://localhost:5173>. Run `npm run build` when you are done, so `npm start` serves the new build. To try accounts mode locally, start the server with `AUTH=1 PUBLIC_URL=http://localhost:5180 DATA_DIR=./data`.

| Script | Does |
|---|---|
| `npm run build` | Patch Excalidraw, copy fonts, build the client into `dist/` |
| `npm start` | Serve `dist/` and the API |
| `npm run dev` | Vite dev server with hot reload |
| `npm run dev:server` | API server with restart on change |

`npm install` and `npm run build` run `scripts/patch-excalidraw.mjs`, which lifts Excalidraw's image size limits and allows images in the shape library.

### Project layout

| Path | What lives there |
|---|---|
| `server.js` | Express server: drawings API, static files, local or accounts mode |
| `space.js` | One user's drawing folder: paths, versions, search, trash, storage use |
| `versions.js`, `search.js`, `paths.js` | Version history, full-text search, path helpers |
| `auth/` | Accounts: users and sessions store, passwords, Google sign-in, admin API |
| `src/` | React client; `Root.jsx` picks local, accounts or guest mode, `App.jsx` is the editor, `api.js` talks to the server, `guestStore.js` stores guest data in the browser |
| `public/` | Favicon, link-preview image (`og-image.png`) and the privacy page |
| `scripts/` | Build patches and `deploy.sh` |
| `deploy/` | Server setup script, systemd unit, Caddyfile, example settings |
| `start.bat`, `start.command`, `start.sh` | One-click start on Windows, macOS, Linux |

## Third-party licenses

- [Excalidraw](https://github.com/excalidraw/excalidraw), MIT.
- [@imgly/background-removal](https://github.com/imgly/background-removal-js), AGPL-3.0. It is free for personal use, but anyone who runs Distit as a service for other people must publish its source code.
