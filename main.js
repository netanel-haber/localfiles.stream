import "./style.css";
import van from "vanjs-core";
import { registerSW } from "virtual:pwa-register";
import { read, write } from "./shared.js";

const { tags } = van;
const { a, button, div, h2, li, p, pre, section, span } = tags;
const { svg, path } = tags("http://www.w3.org/2000/svg");
const repository = "https://github.com/netanel-haber/localfiles.stream";
const metadataKey = "localFilesAppMetadata";
const positionKey = "localFilesPlayback";
// Check for interrupted shares and open IndexedDB while constructing the UI.
const sharedQueue = read("sharedFiles", (store) => store.getAll());
const debug = van.state(localStorage.debugMode === "true" || location.hash === "#debug");
const logSummary = tags.summary("Console (0)");
const logOutput = div({ class: "output" });
const failure = van.state(null);
const toast = van.state("");
const current = van.state(null);
const sidebarOpen = van.state(false);
const narrow = matchMedia("(max-width: 767px)");
const mobile = van.state(narrow.matches);
narrow.onchange = () => {
  mobile.val = narrow.matches;
  sidebarOpen.val = false;
};

function log(level, ...args) {
  if (!debug.val) return;
  const time = new Date().toLocaleTimeString();
  const message = args
    .map((arg) => {
      if (typeof arg !== "object" || arg instanceof Error) return String(arg);
      try {
        return JSON.stringify(arg, null, 2);
      } catch {
        return String(arg);
      }
    })
    .join(" ");
  if (logOutput.childElementCount === 200) logOutput.firstElementChild.remove();
  logOutput.append(pre({ class: level }, `${time}  ${level.toUpperCase()}  ${message}`));
  refreshLog();
}

function refreshLog() {
  logSummary.textContent = `Console (${logOutput.childElementCount})`;
  if (logOutput.parentElement?.open) {
    requestAnimationFrame(() => {
      logOutput.scrollTop = logOutput.scrollHeight;
    });
  }
}

for (const level of ["log", "error", "warn", "info"]) {
  const original = console[level];
  console[level] = (...args) => {
    original.apply(console, args);
    log(level, ...args);
  };
}
navigator.serviceWorker?.addEventListener("message", ({ data }) => {
  if (data?.type === "SW_LOG") log(data.level, data.message);
});

function showError(error, context = "") {
  console.error(error, context);
  failure.val = {
    message: error?.message || String(error),
    details: [context, error?.stack].filter(Boolean).join("\n"),
  };
}

window.onerror = (message, source, line, column, error) => {
  showError(error || message, `${source}:${line}:${column}`);
  return true;
};
window.addEventListener("unhandledrejection", (event) => {
  showError(event.reason ?? "Unknown error");
  event.preventDefault();
});

let updateServiceWorker;
window.addEventListener("load", () => {
  updateServiceWorker = registerSW({ onRegisterError: console.error });
});
async function checkForUpdates({ currentTarget }) {
  currentTarget.disabled = true;
  currentTarget.textContent = "Checking…";
  try {
    await updateServiceWorker?.(true);
  } catch (error) {
    console.error("Error checking for updates", error);
  } finally {
    location.reload();
  }
}

function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch (error) {
    showError(error, key);
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    showError(error, key);
    if (error.name === "QuotaExceededError") alert("Storage full. Could not save your library.");
  }
}

// Overlay the latest position before normalizing older libraries.
let checkpoint = stored(positionKey, null);
function mediaFile(meta) {
  let { progress, duration, interactedAt, isNew, ...info } =
    meta.id === checkpoint?.id ? { ...meta, ...checkpoint } : meta;
  if (!Number.isFinite(progress)) progress = 0;
  if (!Number.isFinite(duration)) duration = 0;
  if (typeof interactedAt !== "string") interactedAt = null;
  if (typeof isNew !== "boolean") isNew = !(interactedAt || progress > 0 || duration > 0);
  return { ...info, playback: van.state({ progress, duration, interactedAt, isNew }) };
}

const files = van.state(stored(metadataKey, []).map(mediaFile));
const hasSidebar = van.derive(() => mobile.val || files.val.length > 0);
// Build the mobile list on first open, then preserve its scroll position.
const showLibrary = van.derive((shown) => shown || !mobile.val || sidebarOpen.val);

function saveLibrary() {
  const metadata = files.val.map(({ playback, ...info }) => ({ ...info, ...playback.val }));
  if (save(metadataKey, metadata)) {
    localStorage.removeItem(positionKey);
    checkpoint = null;
  }
}

let toastTimer;
function dismissToast() {
  clearTimeout(toastTimer);
  toast.val = "";
}

async function addFiles(incoming, shared = false) {
  const added = [];
  let first;
  for (const [index, file] of incoming.entries()) {
    const id = `file-${Date.now()}-${index}`;
    const name = file.name || `shared-${id}.${file.type.split("/")[1] || "bin"}`;
    if (file.size > 1000 * 1024 * 1024) {
      alert(`${name} exceeds the 1,000 MiB limit.`);
      continue;
    }
    try {
      await write("mediaFiles", (store) => store.put({ id, blob: file }));
      added.push(
        mediaFile({ id, name, type: file.type, size: file.size, dateAdded: new Date().toISOString() }),
      );
      first ??= file;
    } catch (error) {
      console.error(error);
      alert(`Storage error. Could not save ${name}.`);
    }
  }
  const count = added.length;
  if (!count) return false;
  files.val = files.val.concat(added);
  saveLibrary();
  playFile(added[0], first);
  clearTimeout(toastTimer);
  toast.val = `${count} ${shared ? "shared " : ""}file${count === 1 ? "" : "s"} added`;
  console.log(toast.val);
  toastTimer = setTimeout(dismissToast, 5000);
  return true;
}

// Keep the progress bars live. Persist just the active file every five
// seconds and immediately on pauses, seeks, backgrounding and file switches.
let lastSave = 0;
function syncPlayback({ type } = {}) {
  const item = current.val;
  if (!item || !player.src) return;
  const state = { ...item.playback.val };
  if (Number.isFinite(player.duration)) state.duration = player.duration;
  if (player.readyState && type !== "durationchange") state.progress = player.currentTime;
  if (type === "play") {
    state.isNew = false;
    state.interactedAt ??= new Date().toISOString();
  }
  item.playback.val = state;
  if (type === "durationchange" || (type === "timeupdate" && performance.now() - lastSave < 5000)) return;
  checkpoint = { id: item.id, ...state };
  lastSave = performance.now();
  save(positionKey, checkpoint);
}

window.addEventListener("pagehide", syncPlayback);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) syncPlayback();
});

const player = tags.video({
  id: "media-player",
  controls: true,
  controlsList: "nodownload",
  playsinline: true,
  preload: "auto",
  onplaying: () => {
    if (current.val && localStorage.lastPlayedFileId !== current.val.id) {
      localStorage.setItem("lastPlayedFileId", current.val.id);
    }
  },
  onerror: () => {
    alert(`Error playing media: ${player.error?.message || "Unknown error"}`);
    selectFile(null);
  },
});
for (const event of ["durationchange", "timeupdate", "pause", "seeked", "ended", "play"]) {
  player.addEventListener(event, syncPlayback);
}

function selectFile(item) {
  if (current.val === item) return;
  if (player.src) {
    syncPlayback();
    player.pause();
    if (player.src.startsWith("blob:")) URL.revokeObjectURL(player.src);
    player.removeAttribute("src");
    player.load();
  }
  if (item && checkpoint && checkpoint.id !== item.id) saveLibrary();
  current.val = item;
  player.classList.toggle("audio", !!item?.type?.startsWith("audio/"));
}

async function readBlob(item) {
  const record = await read("mediaFiles", (store) => store.get(item.id));
  return record?.blob ?? null;
}

async function playFile(item, blob) {
  closeSidebar();
  selectFile(item);
  if (!player.src) {
    console.log("Opening file", item.name);
    if (blob === undefined) blob = await readBlob(item);
    if (current.val !== item || player.src) return;
    if (!blob && !item.data) {
      console.warn("Missing file in IndexedDB", item.id);
      return forgetFile(item);
    }
    if (blob?.type.startsWith("audio/")) player.classList.add("audio");
    player.src = blob ? URL.createObjectURL(blob) : item.data;
    player.currentTime = item.playback.val.progress;
  }
  // Keep native controls available if autoplay is blocked.
  player.play().catch((error) => {
    if (error.name !== "AbortError") console.warn("Playback", error);
  });
}

async function deleteFiles(item) {
  try {
    await write("mediaFiles", (store) => (item ? store.delete(item.id) : store.clear()));
    forgetFile(item);
  } catch (error) {
    console.error(error);
    alert("Could not remove files from the library.");
  }
}

function forgetFile(item) {
  if (!item || item === current.val) selectFile(null);
  if (!item || item.id === localStorage.lastPlayedFileId) localStorage.removeItem("lastPlayedFileId");
  files.val = item ? files.val.filter((file) => file !== item) : [];
  if (!files.val.length) closeSidebar();
  saveLibrary();
}

async function start() {
  const params = new URLSearchParams(location.search);
  const shared = params.get("shared") === "true";
  const failed = params.get("error") === "share_failed";
  if (shared || failed) history.replaceState({}, "", location.pathname);
  if (failed && !shared) {
    const error = new Error(params.get("error_msg") || "Failed to share files");
    error.name = params.get("error_name") || "ShareError";
    showError(error, "Android share operation");
  }

  const last = localStorage.lastPlayedFileId;
  const item = files.val.find((file) => file.id === last);
  const initial = shared ? null : (item ?? null);
  selectFile(initial);
  const [queued, blob] = await Promise.all([
    sharedQueue.catch(showError),
    initial && readBlob(initial).catch(showError),
  ]);
  if (queued?.length) {
    const added = await addFiles(
      queued.map((entry) => entry.file),
      true,
    );
    await write("sharedFiles", (store) => store.clear());
    if (added) return;
  }
  if (item && current.val === initial && files.val.includes(item)) {
    playFile(item, initial ? blob : undefined);
  }
}

function FileTitle(item) {
  const isNew = van.derive(() => item.playback.val.isNew);
  function progressStyle() {
    const { progress, duration } = item.playback.val;
    return `--played: ${duration > 0 ? (progress / duration) * 100 : 0}%`;
  }
  return span(
    { class: "file-title", style: progressStyle },
    span({ class: "file-name" }, item.name || "Unnamed file"),
    () => (isNew.val ? span({ class: "badge", "aria-label": "New, unplayed" }, "New") : ""),
  );
}

function confirmDeleteAll() {
  const prompt = tags.dialog(
    { "aria-labelledby": "confirm-title", onclose: () => prompt.remove() },
    h2({ id: "confirm-title" }, "Remove all files from this library?"),
    tags.form(
      { class: "actions", method: "dialog" },
      button({ autofocus: true }, "Cancel"),
      button({ class: "danger", onclick: () => deleteFiles() }, "Remove all"),
    ),
  );
  document.body.append(prompt);
  prompt.showModal();
}

function FileItem(item) {
  const label = `Remove ${item.name || "unnamed file"} from library`;
  return li(
    { "aria-current": () => (current.val === item ? "true" : "false") },
    button({ class: "file-entry", onclick: () => playFile(item) }, FileTitle(item)),
    button({ class: "remove", "aria-label": label, onclick: () => deleteFiles(item) }, "×"),
  );
}

function Library() {
  if (!showLibrary.val) return "";
  return files.val.length ? tags.ul(files.val.map(FileItem)) : p("No files yet");
}

function Sidebar() {
  if (!hasSidebar.val) return "";
  return tags.aside(
    { id: "files", "aria-label": "Files", inert: () => mobile.val && !sidebarOpen.val },
    div({ class: "library" }, Library, () =>
      files.val.length ? button({ class: "danger", onclick: confirmDeleteAll }, "Remove all") : AddButton(),
    ),
    Footer(),
  );
}

const picker = tags.input({
  type: "file",
  accept: "audio/*,video/*",
  multiple: true,
  hidden: true,
  onchange: () => {
    const selected = Array.from(picker.files);
    picker.value = "";
    addFiles(selected);
  },
});

function AddButton() {
  return button({ class: "upload", onclick: () => picker.click() }, "Add files");
}

function Icon(size, d, mirror = false) {
  return svg(
    {
      width: size,
      height: size,
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": size === 24 ? 2 : 2.5,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    },
    path({ d, transform: mirror ? `translate(${size} 0) scale(-1 1)` : "" }),
  );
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
  Icon(24, () => (sidebarOpen.val ? "M5 5L19 19M19 5L5 19" : "M3 6H21M3 12H21M3 18H21")),
);

function closeSidebar() {
  if (!sidebarOpen.val) return;
  sidebarOpen.val = false;
  menuButton.focus();
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (sidebarOpen.val) closeSidebar();
  else dismissToast();
});

function PlayerHeading() {
  if (!files.val.length) {
    return section({ class: "empty" }, h2("No files yet"), p("Audio or video"), AddButton());
  }
  return current.val ? h2(FileTitle(current.val)) : p("No file selected");
}

function SkipButton(seconds) {
  const forward = seconds > 0;
  const label = `Skip ${forward ? "forward" : "back"} 10 seconds`;
  let lastSkip = -Infinity;
  return button(
    {
      class: "skip",
      "aria-label": label,
      title: label,
      onclick: ({ timeStamp }) => {
        if (!Number.isFinite(player.duration) || timeStamp - lastSkip < 200) return;
        lastSkip = timeStamp;
        player.currentTime = Math.max(0, Math.min(player.duration, player.currentTime + seconds));
      },
    },
    Icon(40, "M15 8h5a14 14 0 1 1-12.12 7M20 3l-6 5 6 5", forward),
    span({ "aria-hidden": "true" }, "10"),
  );
}

function SkipControls() {
  if (!current.val) return "";
  return div({ class: "skip-controls" }, SkipButton(-10), SkipButton(10));
}

function ErrorBanner() {
  const error = failure.val;
  if (!error) return "";
  function dismiss() {
    failure.val = null;
  }
  return section(
    { class: "error-banner", role: "alert" },
    tags.details(tags.summary(error.message), pre(error.details)),
    button({ onclick: dismiss }, "Dismiss"),
  );
}

function LogViewer() {
  if (!debug.val) return "";
  function clearLog() {
    logOutput.replaceChildren();
    refreshLog();
  }
  return section(
    { class: "logs" },
    tags.details({ ontoggle: refreshLog }, logSummary, logOutput),
    button({ onclick: clearLog }, "Clear"),
  );
}

function Footer() {
  return tags.footer(
    tags.nav(
      a({ href: repository, target: "_blank", rel: "noopener noreferrer" }, "GitHub"),
      a(
        { href: `${repository}/commit/${__COMMIT_SHA__}`, target: "_blank", rel: "noopener noreferrer" },
        "Build ",
        tags.code(__COMMIT_SHA__.slice(0, 7)),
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

start().catch((error) => showError(error));

van.add(
  document.getElementById("app"),
  tags.header(menuButton, tags.h1("localfiles", span(".stream")), picker, () =>
    files.val.length ? AddButton() : "",
  ),
  ErrorBanner,
  div(
    { class: "content" },
    Sidebar,
    () => (sidebarOpen.val ? div({ class: "scrim", onclick: closeSidebar }) : ""),
    tags.main(
      { inert: sidebarOpen },
      div({ class: "player" }, PlayerHeading, () => (current.val ? player : "")),
      SkipControls,
    ),
    div(
      { class: "toast", role: "status", hidden: () => !toast.val },
      span(toast),
      button({ "aria-label": "Dismiss notification", onclick: dismissToast }, "×"),
    ),
  ),
  LogViewer,
  () => (hasSidebar.val ? "" : Footer()),
);
