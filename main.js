import "./style.css";
import van from "vanjs-core";
import { registerSW } from "virtual:pwa-register";
import { formatLogMessage, openDatabase, objectStore, requestResult } from "./shared.js";

const {
  a,
  aside,
  button,
  code,
  details,
  dialog,
  div,
  footer,
  h1,
  h2,
  header,
  input,
  li,
  main,
  nav,
  p,
  pre,
  section,
  span,
  summary,
  ul,
  video,
} = van.tags;
const { svg, path } = van.tags("http://www.w3.org/2000/svg");
const repository = "https://github.com/netanel-haber/localfiles.stream";
const metadataKey = "localFilesAppMetadata";
const debug = van.state(localStorage.getItem("debugMode") === "true" || location.hash === "#debug");
const logs = van.state([]);
const failure = van.state(null);
const files = van.state([]);
const loading = van.state(true);
const current = van.state(null);
const sidebarOpen = van.state(false);
const narrow = matchMedia("(max-width: 767px)");
const mobile = van.state(narrow.matches);
const hasSidebar = van.derive(() => mobile.val || files.val.length > 0);
narrow.onchange = () => {
  mobile.val = narrow.matches;
  sidebarOpen.val = false;
};

function log(level, message) {
  const time = new Date().toLocaleTimeString();
  const entries = [...logs.val, { time, level, message }];
  if (entries.length > 200) entries.shift();
  logs.val = entries;
}

for (const level of ["log", "error", "warn", "info"]) {
  const original = console[level];
  console[level] = (...args) => {
    original.apply(console, args);
    log(level, formatLogMessage(args, 2));
  };
}
navigator.serviceWorker?.addEventListener("message", ({ data }) => {
  if (data?.type === "SW_LOG") log(data.level, data.message);
});

function showError(error, context = "") {
  console.error(error, context);
  failure.val = {
    message: error.message || String(error),
    details: [context, error.stack].filter(Boolean).join("\n"),
  };
}

function handleError(error) {
  console.error(error);
  if (debug.val) throw error;
}

window.onerror = (message, source, line, column, error) => {
  showError(error || new Error(message), `${source}:${line}:${column}`);
  return true;
};
window.addEventListener("unhandledrejection", (event) => {
  showError(
    event.reason ?? new Error("Unknown error"),
    `Rejection Reason:\n${event.reason}\nPromise: ${event.promise}`,
  );
  event.preventDefault();
});

let updateServiceWorker;
window.addEventListener("load", () => {
  updateServiceWorker = registerSW({
    onRegistered: () => console.log("Service worker registered"),
    onRegisterError: (error) => console.error("Service worker registration error", error),
  });
});

async function checkForUpdates({ currentTarget }) {
  currentTarget.disabled = true;
  currentTarget.textContent = "Checking…";
  console.log("Checking for updates...");
  try {
    await updateServiceWorker?.(true);
  } catch (error) {
    console.error("Error checking for updates:", error);
  } finally {
    location.reload();
  }
}

// Older libraries have no explicit New flag or interaction timestamp.
function mediaFile({ progress, duration, interactedAt, isNew, ...meta }, file) {
  if (!Number.isFinite(progress)) progress = 0;
  if (!Number.isFinite(duration)) duration = 0;
  if (typeof interactedAt !== "string") interactedAt = null;
  if (typeof isNew !== "boolean") isNew = !(interactedAt || progress > 0 || duration > 0);
  return { ...meta, file, playback: van.state({ progress, duration, interactedAt, isNew }) };
}

function saveLibrary() {
  try {
    const metadata = files.val.map(({ file, playback, ...meta }) => ({ ...meta, ...playback.val }));
    localStorage.setItem(metadataKey, JSON.stringify(metadata));
  } catch (error) {
    handleError(error);
    if (error.name === "QuotaExceededError") alert("Storage full. Could not save the file list.");
  }
}

let database;
async function getDatabase() {
  if (database) return database;
  try {
    if (!window.indexedDB) throw new Error("IndexedDB is not supported in this browser");
    database = await openDatabase();
    database.onerror = (event) => console.error("Database error", event.target.error);
    database.onclose = () => {
      database = null;
    };
    console.log("IndexedDB opened");
    return database;
  } catch (error) {
    alert(
      error.name === "QuotaExceededError"
        ? "Storage full. Delete files to free up space."
        : `Database error: ${error.message}`,
    );
    throw error;
  }
}

async function loadLibrary() {
  const db = await getDatabase();
  const metadata = JSON.parse(localStorage.getItem(metadataKey) || "[]");
  const library = [];
  for (const meta of metadata) {
    try {
      const record = await requestResult(objectStore(db, "mediaFiles").get(meta.id));
      if (record?.blob) library.push(mediaFile(meta, record.blob));
      else console.warn("Missing file in IndexedDB", meta.id);
    } catch (error) {
      handleError(error);
    }
  }
  files.val = library;
  console.log(`Loaded ${library.length} of ${metadata.length} files`);
}

async function addFiles(incoming) {
  const db = await getDatabase();
  const added = [];
  for (const [index, file] of incoming.entries()) {
    const name = file.name || `shared-file-${Date.now()}-${index}.${file.type.split("/")[1] || "bin"}`;
    if (file.size > 1000 * 1024 * 1024) {
      alert(`${name} exceeds the 1,000 MiB limit.`);
      continue;
    }
    const id = `file-${Date.now()}-${index}`;
    console.log(`Processing file ${index + 1}/${incoming.length}: ${name}`);
    try {
      await requestResult(objectStore(db, "mediaFiles", "readwrite").put({ id, blob: file }));
      const meta = { id, name, type: file.type, size: file.size, dateAdded: new Date().toISOString() };
      added.push(mediaFile(meta, file));
      console.log("Saved to IndexedDB", name);
    } catch (error) {
      handleError(error);
      alert(`Storage error. Could not save ${name}.`);
    }
  }
  if (added.length) {
    files.val = [...files.val, ...added];
    saveLibrary();
    console.log(`Added ${added.length} files to library`);
  }
  return added;
}

function playAddedFiles(added, shared = false) {
  const count = added.length;
  if (!count) return false;
  alert(`${count} ${shared ? "shared " : ""}${count === 1 ? "file" : "files"} added`);
  playFile(added[0]);
  return true;
}

function updatePlayback(changes) {
  const item = current.val;
  if (!item) return;
  item.playback.val = { ...item.playback.val, ...changes };
  saveLibrary();
}

function updateDuration() {
  const { duration } = player;
  if (Number.isFinite(duration) && duration > 0 && duration !== current.val?.playback.val.duration) {
    updatePlayback({ duration });
  }
}

const player = video({
  id: "media-player",
  controls: true,
  controlsList: "nodownload",
  playsinline: true,
  preload: "auto",
  onloadedmetadata: updateDuration,
  ondurationchange: updateDuration,
  ontimeupdate: () => updatePlayback({ progress: player.currentTime }),
  onended: () => {
    console.log("Media ended");
    if (Number.isFinite(player.duration)) updatePlayback({ progress: player.duration });
  },
  onplay: () => {
    const item = current.val;
    if (!item) return;
    console.log("Media started playing", item.name);
    const { isNew, interactedAt } = item.playback.val;
    if (isNew || !interactedAt) {
      updatePlayback({ isNew: false, interactedAt: interactedAt || new Date().toISOString() });
    }
  },
  onerror: () => {
    console.error("Media player error", player.error);
    alert(`Error playing media: ${player.error?.message || "Unknown error"}`);
    stopPlayback();
  },
});

// Only the selected file needs a live blob URL.
let sourceUrl;
function stopPlayback() {
  current.val = null;
  player.pause();
  player.removeAttribute("src");
  player.load();
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = null;
}

async function playFile(item) {
  try {
    console.log("Opening file", item.name);
    stopPlayback();
    if (item.file instanceof Blob) sourceUrl = URL.createObjectURL(item.file);
    else if (typeof item.data !== "string" || !item.data) {
      alert(`Cannot play ${item.name}: Invalid source format`);
      return;
    }
    current.val = item;
    closeSidebar();
    player.classList.toggle(
      "audio",
      item.file?.type?.startsWith("audio/") || item.type?.startsWith("audio/"),
    );
    player.src = sourceUrl || item.data;
    player.currentTime = item.playback.val.progress;
    await player.play();
    if (current.val === item) {
      localStorage.setItem("lastPlayedFileId", item.id);
      console.log("Saved last played file", item.id);
    }
  } catch (error) {
    // Autoplay may be blocked. Keep the native controls available.
    if (error.name !== "AbortError") console.warn("Playback", error);
  }
}

async function deleteFiles(item) {
  try {
    const store = objectStore(await getDatabase(), "mediaFiles", "readwrite");
    await requestResult(item ? store.delete(item.id) : store.clear());
    console.log("Deleted from IndexedDB", item?.name ?? "all files");
  } catch (error) {
    handleError(error);
    alert("Could not remove files from the library.");
    return;
  }

  if (!item || item === current.val) stopPlayback();
  try {
    if (!item || item.id === localStorage.getItem("lastPlayedFileId")) {
      localStorage.removeItem("lastPlayedFileId");
    }
  } catch (error) {
    console.warn("Could not clear the last played file", error);
  }
  files.val = item ? files.val.filter((file) => file !== item) : [];
  if (!files.val.length) closeSidebar();
  saveLibrary();
}

async function handleLaunch() {
  const params = new URLSearchParams(location.search);
  const shared = params.get("shared") === "true";
  const failed = params.get("error") === "share_failed";
  if (shared || failed) history.replaceState({}, "", location.pathname);
  if (failed && !shared) {
    const error = new Error(params.get("error_msg") || "Failed to share files");
    error.name = params.get("error_name") || "ShareError";
    showError(error, "Android share operation");
    return;
  }

  // An interrupted share can leave files queued even on a normal launch.
  const db = await getDatabase();
  const queued = await requestResult(objectStore(db, "sharedFiles").getAll());
  if (queued.length) {
    console.log(`Found ${queued.length} shared files`);
    const added = await addFiles(queued.map(({ file }) => file));
    // Finish the handoff before the confirmation can block the page.
    await requestResult(objectStore(db, "sharedFiles", "readwrite").clear());
    return playAddedFiles(added, true);
  }
}

function FileTitle(item) {
  return span(
    { class: "file-title" },
    span({ class: "file-name" }, item.name || "Unnamed file"),
    () => (item.playback.val.isNew ? span({ class: "badge", "aria-label": "New, unplayed" }, "New") : ""),
    span(
      { class: "track", "aria-hidden": "true" },
      span({
        style: () => {
          const { progress, duration } = item.playback.val;
          const percent = duration > 0 ? (progress / duration) * 100 : 0;
          return `width: ${Math.max(0, Math.min(100, percent))}%`;
        },
      }),
    ),
  );
}

function confirmDeleteAll() {
  const prompt = dialog(
    { "aria-labelledby": "confirm-title", onclose: () => prompt.remove() },
    h2({ id: "confirm-title" }, "Remove all files from this library?"),
    div(
      { class: "actions" },
      button({ onclick: () => prompt.close(), autofocus: true }, "Cancel"),
      button(
        {
          class: "danger",
          onclick: () => {
            prompt.close();
            deleteFiles();
          },
        },
        "Remove all",
      ),
    ),
  );
  document.body.append(prompt);
  prompt.showModal();
}

function FileItem(item) {
  return li(
    { "aria-current": () => (current.val === item ? "true" : "false") },
    button({ class: "file-entry", onclick: () => playFile(item) }, FileTitle(item)),
    button(
      {
        class: "remove",
        "aria-label": `Remove ${item.name || "unnamed file"} from library`,
        onclick: () => deleteFiles(item),
      },
      "×",
    ),
  );
}

function Sidebar() {
  if (!hasSidebar.val) return "";
  return aside(
    { id: "files", "aria-label": "Files", inert: () => mobile.val && !sidebarOpen.val },
    div(
      { class: "library" },
      () => (files.val.length ? ul(files.val.map(FileItem)) : p("No files yet")),
      () =>
        files.val.length ? button({ class: "danger", onclick: confirmDeleteAll }, "Remove all") : AddButton(),
    ),
    Footer(),
  );
}

const picker = input({
  type: "file",
  accept: "audio/*,video/*",
  multiple: true,
  hidden: true,
  onchange: async () => {
    const selected = Array.from(picker.files);
    picker.value = "";
    if (!selected.length) return;
    try {
      playAddedFiles(await addFiles(selected));
    } catch (error) {
      handleError(error);
      alert("Could not add the selected files.");
    }
  },
});

function AddButton() {
  return button({ class: "upload", onclick: () => picker.click() }, "Add files");
}

const menuButton = button(
  {
    id: "files-toggle",
    "aria-controls": "files",
    "aria-label": () => (sidebarOpen.val ? "Close file menu" : "Open file menu"),
    "aria-expanded": () => String(sidebarOpen.val),
    onclick: () => {
      sidebarOpen.val = !sidebarOpen.val;
    },
  },
  svg(
    {
      width: 24,
      height: 24,
      "aria-hidden": "true",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
    },
    path({ d: () => (sidebarOpen.val ? "M5 5L19 19M19 5L5 19" : "M3 6H21M3 12H21M3 18H21") }),
  ),
);

function closeSidebar() {
  if (!sidebarOpen.val) return;
  sidebarOpen.val = false;
  menuButton.focus();
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) closeSidebar();
});

function PlayerHeading() {
  if (loading.val) return p({ role: "status" }, "Loading…");
  if (!files.val.length) {
    return section(
      { class: "empty" },
      h2("No files yet"),
      p("Audio or video · Up to 1,000 MiB each"),
      AddButton(),
    );
  }
  return current.val ? h2(FileTitle(current.val)) : p("No file selected");
}

function Disclosure(label, content) {
  const open = van.state(false);
  return details(
    {
      ontoggle: ({ target }) => {
        open.val = target.open;
      },
    },
    summary(label),
    () => (open.val ? content() : ""),
  );
}

function ErrorBanner() {
  const error = failure.val;
  if (!error) return "";
  return section(
    { class: "error-banner", role: "alert" },
    Disclosure(error.message, () => pre(error.details)),
    button(
      {
        onclick: () => {
          failure.val = null;
        },
      },
      "Dismiss",
    ),
  );
}

function LogViewer() {
  if (!debug.val) return "";
  return section(
    { class: "logs" },
    Disclosure(
      () => `Console (${logs.val.length})`,
      () => {
        const output = div(
          { class: "output" },
          logs.val.map(({ time, level, message }) =>
            pre({ class: level }, `${time}  ${level.toUpperCase()}  ${message}`),
          ),
        );
        requestAnimationFrame(() => {
          output.scrollTop = output.scrollHeight;
        });
        return output;
      },
    ),
    button(
      {
        onclick: () => {
          logs.val = [];
        },
      },
      "Clear",
    ),
  );
}

function Footer() {
  return footer(
    nav(
      a({ href: repository, target: "_blank", rel: "noopener noreferrer" }, "GitHub"),
      a(
        { href: `${repository}/commit/${__COMMIT_SHA__}`, target: "_blank", rel: "noopener noreferrer" },
        "Build ",
        code(__COMMIT_SHA__.slice(0, 7)),
      ),
    ),
    button(
      {
        "aria-pressed": () => String(debug.val),
        "aria-label": "Debug log",
        onclick: () => {
          debug.val = !debug.val;
          localStorage.setItem("debugMode", debug.val);
        },
      },
      () => (debug.val ? "Debug log on" : "Debug log off"),
    ),
    button({ class: "update", onclick: checkForUpdates }, "Check for updates"),
  );
}

van.add(
  document.getElementById("app"),
  header(menuButton, h1("localfiles", span(".stream")), picker, () => (files.val.length ? AddButton() : "")),
  ErrorBanner,
  div(
    { class: "content" },
    Sidebar,
    () => (sidebarOpen.val ? div({ class: "scrim", onclick: closeSidebar }) : ""),
    main(
      { inert: sidebarOpen },
      div({ class: "player" }, PlayerHeading, () => (current.val ? player : "")),
    ),
  ),
  LogViewer,
  () => (hasSidebar.val ? "" : Footer()),
);

async function start() {
  navigator.storage
    ?.estimate?.()
    .then(({ usage, quota }) => {
      const percent = (usage / quota) * 100;
      console.log(`Storage usage: ${percent.toFixed(2)}% of quota`);
      if (percent > 80) console.warn("Storage is nearing capacity");
    })
    .catch(console.warn);

  await loadLibrary().catch(handleError);
  loading.val = false;
  if (await handleLaunch().catch(handleError)) return;
  const last = localStorage.getItem("lastPlayedFileId");
  const item = files.val.find((file) => file.id === last);
  if (item) {
    console.log("Restoring playback", item.name);
    playFile(item);
  }
}

start().catch((error) => showError(error));
