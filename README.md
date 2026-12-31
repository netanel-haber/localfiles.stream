<p align="center">
<img height="200px" src="./public/download_app.jpg"/></p>

# localfiles.stream

A minimalistic, offline-first PWA for playing local audio and video files that remembers where you stopped.

## Features

- Offline-first: Works without internet connection
- PWA: Installable on your device
- On phones, tap **Library** to browse saved media, **Files** to choose local files, or **Links** to import from a URL.
- For audio on phones, drag the timeline to seek, hold either 10-second button for larger jumps, or tap **1×** to change speed. Video and desktop playback use the browser's own controls.
- Choose **Links**, paste a direct audio or video URL, then tap **Add link** to save the file offline (up to 1,000 MiB). The source server must allow cross-origin downloads.
- When playback finishes, choose **Yes**, **No**, or **Yes, and play next** to remove the file from the library. No answer is preselected. Next follows library addition order and is unavailable at the end.
- Supported headphone and system media controls: play/pause, stop (keeps your place), seek backward/forward (10 seconds by default), and previous/next file. Lock-screen controls show the file name and playback position. Available actions depend on your browser and device.
- On Android, long-press the installed app and drag **Play latest** to the home screen. It resumes the last file you played, or opens the newest addition if you haven't played one yet.

## Tech
- [Vite](https://v5.vite.dev/) - Frontend build tool
- [Vite PWA](https://vite-pwa-org.netlify.app/) - PWA plugin for Vite
- [Inter 4.1](https://github.com/rsms/inter/releases/tag/v4.1) - Self-hosted variable font, distributed under the [SIL Open Font License 1.1](public/fonts/Inter-LICENSE.txt)
- The mobile audio player animates an adaptation of [Turntable by ben](https://openclipart.org/detail/18971/turntable-by-ben), released into the [public domain under CC0](https://openclipart.org/share).

<details>
<summary>Agents</summary>

## Project Shape

- `index.html` contains the static UI, a file row template, CSS and the browser module. Vite keeps the bundled module inline in production.
- The page and `public/sw.js` use `shared.js` for IndexedDB and file metadata. The share target saves blobs directly to the library and queues metadata for the page.
- File metadata is stored in Local Storage and file blobs in IndexedDB. Preserve compatibility when adding fields by normalizing missing values.

## Current UX Expectations

- Do not show a redundant `Your Files` heading in the sidebar.
- Sidebar file titles should wrap to show the full name. Prefer normal whitespace wrapping and use `overflow-wrap: break-word` only as fallback.
- The currently playing file should be visibly highlighted in the sidebar.
- On phones the app bar and playback controls sit at the bottom. The library opens with the current file closest to the bar and recent additions above it.
- Show the current file title in the main player area. The player separates “Series - Episode” titles and hides the extension. The library keeps the original filename.
- Keep red progress underlines in the sidebar only. The player already has a seek bar.
- Files can show a `New` badge.
- Uploading a file should not by itself clear `New`.
- Any playback start counts as interaction and should clear `New`, including autoplay after upload and autoplay when restoring the last played file.

## Workflow Preferences

- For small UI-only changes, do not run `npm run build` by default. It is usually noise here.
- Run the build only when the change could affect bundling/imports/build-time behavior, or when the user explicitly asks for verification.

## Sem Compress

- Semantic compression means removing duplicated behavior, repeated control flow, dead wrappers, or low-value helper layers.
- It does not mean whitespace cleanup, brace cleanup, converting `function` declarations to `const`, shortening names, or any other syntactic churn that leaves the same logic in place.
- Do not count log removal as semantic compression unless the logging path itself is duplicated or structurally redundant.
- If the user says to stay single-file, do not treat file-splitting as cleanup.
- Prefer concrete helpers that collapse real repetition:
  - File titles and badges shared by the sidebar and player.
  - Player event handlers that update the active file.
  - Repeated DB/store access paths and stored-file reconstruction.
  - Repeated launch/share/restore control flow.
- Reject refactors that only hide code structure or move lines around.
- If a large LOC target cannot be reached honestly under the current constraints, say so plainly instead of padding the diff with fake cleanup.
- In this repo, single-file sem-compress can remove far fewer than 500 lines unless architecture changes are allowed.

</details>
