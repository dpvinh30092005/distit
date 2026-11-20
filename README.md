# Distit

A self-hosted drawing app built on [Excalidraw](https://github.com/excalidraw/excalidraw) that autosaves to your own disk. Each drawing is a `.excalidraw` file in the `drawings/` folder, written automatically about one second after every change. The interface is in Vietnamese.

## Run

On Windows, double-click `start.bat`. It installs packages and builds the app on first run, then opens `http://localhost:5180` in your browser. Keep the console window open while you draw; closing it stops the server.

Or from a terminal:

```bash
git clone https://github.com/dpvinh30092005/distit.git
cd distit
npm install
npm run build
npm start
```

Requires Node.js 20.19+ or 22.12+.

## Features

- **Autosave**: the top-right corner shows `Đã lưu hh:mm:ss` (saved at). `Ctrl+S` saves immediately.
- **Multiple drawings**: listed in the left sidebar. `+ Mới` (New) creates one; click to open; double-click or ✎ to rename.
- **Delete** (✕): the file is moved to `drawings/.trash/`, not erased. To restore it, move the file back into `drawings/` and remove the timestamp from its name.
- **Shape library**: stored in `drawings/library.excalidrawlib` and shared by every drawing. Images can be added to it too; their data is kept in `drawings/library-files/`. Stock Excalidraw blocks images in the library, so `scripts/patch-excalidraw.mjs` patches it (runs automatically after `npm install` and before `npm run build`).
- **Public libraries**: open the Library panel (book icon) and click `Browse libraries` to visit libraries.excalidraw.com. Click `Add to Excalidraw` on any library and it is downloaded into the shared library file above. Needs an internet connection.
- **Highlighter**: click the marker button in the top-right corner to draw even, translucent strokes. The panel below it sets the color, the stroke size and the opacity, and remembers them. Size is measured on screen at the current zoom, so a 12px stroke looks 12px whether you are at 100% or 350%. Switching to any other tool turns it off and restores your normal pen.
- **Background removal**: select one or more images and click `Xóa nền ảnh` (Remove background) in the top-right corner. It runs entirely in the browser, so images never leave your machine; `Ctrl+Z` restores the original. The first run downloads the model (about 100 MB, cached in `.cache/`); after that it works offline. Uses [@imgly/background-removal](https://github.com/imgly/background-removal-js), licensed AGPL-3.0: free for personal use, but if you run this app as a service for other people you must publish its source code.
- **Compatible with excalidraw.com**: `.excalidraw` files open there and vice versa. Copy a file into `drawings/` and reload the page.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5180` | Server port |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to allow other machines on your LAN |
| `DRAWINGS_DIR` | `./drawings` | Where drawings are stored (e.g. point it at OneDrive for backups) |

There is no login. With `HOST=0.0.0.0`, anyone on your network can view and edit your drawings.

## Development

Run `npm run dev:server` and `npm run dev` in two terminals, then open `http://localhost:5173`. Run `npm run build` again when you are done.
