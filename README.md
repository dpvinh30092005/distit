# Distit

A self-hosted drawing app built on [Excalidraw](https://github.com/excalidraw/excalidraw) that autosaves to your own disk. Each drawing is a `.excalidraw` file in the `drawings/` folder (or a subfolder of it), written automatically about one second after every change.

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

- **Autosave**: the top-right corner shows `Saved hh:mm:ss`. `Ctrl+S` saves immediately.
- **Multiple drawings**: listed in the left sidebar. `+ New` creates one; click to open; double-click or ✎ to rename.
- **Folders**: nest them as deep as you like (up to 10 levels). The folder button next to `+ New` adds one at the top level; the `⋯` button (or right-click) on a folder adds a drawing or a subfolder inside it, renames it or deletes it. Drag drawings and folders onto a folder to move them, or onto empty space in the list to move them to the top level. Folders are real folders under `drawings/`, so you can also organise them in File Explorer and reload the page.
- **Delete** (✕ on a drawing, `Move to trash` on a folder): it is moved to `drawings/.trash/`, keeping its folder path, not erased. To restore it, move it back into `drawings/` and remove the timestamp from its name.
- **Shape library**: stored in `drawings/library.excalidrawlib` and shared by every drawing. Images can be added to it too; their data is kept in `drawings/library-files/`. Stock Excalidraw blocks images in the library, so `scripts/patch-excalidraw.mjs` patches it (runs automatically after `npm install` and before `npm run build`).
- **Public libraries**: open the Library panel (book icon) and click `Browse libraries` to visit libraries.excalidraw.com. Click `Add to Excalidraw` on any library and it is downloaded into the shared library file above. Needs an internet connection.
- **Highlighter**: click the marker button in the top-right corner to draw even, translucent strokes. The panel below it sets the color, the stroke size and the opacity, and remembers them. Size is measured on screen at the current zoom, so a 12px stroke looks 12px whether you are at 100% or 350%. Switching to any other tool turns it off and restores your normal pen.
- **Screen capture**: the capture button (top right) asks the browser for a screen, window or tab, then lets you drag over the part to keep; it is inserted in the middle of the view. Nothing is uploaded.
- **Video snapshot**: select an embedded video (or click into it to play) and a `Snapshot` button appears under its bottom-right corner. It grabs the frame currently shown and puts it next to the video, stacking later snapshots below earlier ones. YouTube videos come from another site, so each snapshot asks you to let the page see this tab; sharing stops as soon as the frame is taken, so nothing keeps running in the background and slowing the app down. Selecting or dragging a video no longer opens the style panel.
- **Video subtitles**: select an embedded YouTube video and click `Subtitles` under it to turn subtitles on, pick a language to translate them into, and set the text size. It uses YouTube's own captions and automatic translation, shown inside the video; the choice applies to every video and is remembered. Text color and background are set in the video's own gear menu (Subtitles/CC → Options). Videos without captions cannot be subtitled. No screen sharing is needed.
- **Crop images**: select one image and click the crop button (top right), or double-click the image, then drag its corners. The original is kept, so you can crop again or undo.
- **Style panel**: the panel button next to undo/redo hides or shows Excalidraw's left style panel; the choice is remembered.
- **Hide the toolbar**: the button next to it hides or shows the drawing toolbar at the top, for more room to draw. Keyboard shortcuts (`R` rectangle, `P` pen, `V` select…) still work while it is hidden; the choice is remembered.
- **Remembers the view**: each drawing reopens at the scroll position and zoom you left it at, including after a page reload.
- **Background removal**: select one or more images and click the background-removal button (magic wand, top right). It runs entirely in the browser, so images never leave your machine; `Ctrl+Z` restores the original. The first run downloads the model (about 100 MB, cached in `.cache/`); after that it works offline. Uses [@imgly/background-removal](https://github.com/imgly/background-removal-js), licensed AGPL-3.0: free for personal use, but if you run this app as a service for other people you must publish its source code.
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
