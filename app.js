const PAD_COUNT = 12;
const DB_NAME = "soundpad-db";
const STORE = "pads";
const KEY_LABELS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="];

const padsEl = document.querySelector("#pads");
const template = document.querySelector("#padTemplate");
const statusEl = document.querySelector("#status");
const stopAllBtn = document.querySelector("#stopAll");
const clearAllBtn = document.querySelector("#clearAll");

let audioContext;
let db;
let progressFrame = null;
const pads = [];

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dbGet(key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function dbSet(key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbClear() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function getAudio() {
  if (!audioContext) {
    audioContext = new AudioContext({ latencyHint: "interactive" });
  }
  return audioContext;
}

function ensureAudio() {
  getAudio();
  if (audioContext.state === "suspended") {
    return audioContext.resume();
  }
  return Promise.resolve();
}

function setStatus(text) {
  statusEl.textContent = text;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "ready";
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

function getElapsed(pad) {
  if (!pad.source || !audioContext) return 0;
  return Math.max(0, audioContext.currentTime - pad.startedAt);
}

function setPadProgress(pad, elapsed = 0) {
  const duration = pad.buffer?.duration || 0;
  const remaining = Math.max(0, duration - elapsed);
  const percent = duration ? Math.min(100, (elapsed / duration) * 100) : 0;
  pad.hit.style.setProperty("--progress", `${percent}%`);
  pad.remainingEl.textContent = pad.buffer ? formatDuration(remaining) : "--:--";
}

function updateProgressLoop() {
  let hasPlayingPad = false;
  pads.forEach(pad => {
    if (!pad.source) return;
    hasPlayingPad = true;
    setPadProgress(pad, getElapsed(pad));
  });

  if (hasPlayingPad) {
    progressFrame = requestAnimationFrame(updateProgressLoop);
  } else {
    progressFrame = null;
  }
}

function requestProgressLoop() {
  if (!progressFrame) {
    progressFrame = requestAnimationFrame(updateProgressLoop);
  }
}

function updatePadView(pad) {
  pad.root.classList.toggle("empty", !pad.buffer);
  pad.root.classList.toggle("playing", Boolean(pad.source));
  pad.nameEl.textContent = pad.name || "Drop audio";
  pad.metaEl.textContent = pad.buffer
    ? `${formatDuration(pad.buffer.duration)} · key ${KEY_LABELS[pad.index]}`
    : "Click to choose";
  setPadProgress(pad, pad.source ? getElapsed(pad) : 0);
}

function stopPad(pad) {
  if (!pad.source) return;
  const source = pad.source;
  pad.source = null;
  pad.startedAt = 0;
  source.onended = null;
  try {
    source.stop();
  } catch {
    // Already stopped.
  }
  updatePadView(pad);
}

function stopAll() {
  pads.forEach(stopPad);
  setStatus("Stopped");
}

async function playPad(pad) {
  if (pad.source) {
    stopPad(pad);
    setStatus(`${pad.name} stopped`);
    return;
  }

  if (!pad.buffer) {
    pad.fileInput.click();
    return;
  }

  await ensureAudio();
  const source = audioContext.createBufferSource();
  const gain = audioContext.createGain();
  gain.gain.value = 1;
  source.buffer = pad.buffer;
  source.connect(gain).connect(audioContext.destination);
  source.onended = () => {
    if (pad.source === source) {
      pad.source = null;
      pad.startedAt = 0;
      updatePadView(pad);
    }
  };
  pad.source = source;
  pad.startedAt = audioContext.currentTime;
  source.start(0);
  updatePadView(pad);
  requestProgressLoop();
  setStatus(`${pad.name} playing`);
}

async function decodeFile(file) {
  getAudio();
  const data = await file.arrayBuffer();
  return audioContext.decodeAudioData(data.slice(0));
}

async function assignFile(pad, file) {
  if (!file || !file.type.startsWith("audio/")) {
    setStatus("Choose an audio file");
    return;
  }

  stopPad(pad);
  setStatus(`Loading ${file.name}`);
  try {
    const buffer = await decodeFile(file);
    pad.buffer = buffer;
    pad.name = file.name.replace(/\.[^.]+$/, "");
    await dbSet(`pad-${pad.index}`, { name: pad.name, blob: file });
    updatePadView(pad);
    setStatus(`${pad.name} ready`);
  } catch (error) {
    console.error(error);
    setStatus("Could not load that audio file");
  }
}

async function restorePad(pad) {
  const saved = await dbGet(`pad-${pad.index}`);
  if (!saved?.blob) return;
  try {
    pad.buffer = await decodeFile(saved.blob);
    pad.name = saved.name || saved.blob.name || `Pad ${pad.index + 1}`;
    updatePadView(pad);
  } catch (error) {
    console.warn("Restore failed", error);
  }
}

function makePad(index) {
  const node = template.content.firstElementChild.cloneNode(true);
  const hit = node.querySelector(".hit");
  const numberEl = node.querySelector(".number");
  const nameEl = node.querySelector(".name");
  const metaEl = node.querySelector(".meta");
  const remainingEl = node.querySelector(".remaining");
  const fileInput = node.querySelector(".file");
  const pad = {
    index,
    root: node,
    hit,
    nameEl,
    metaEl,
    remainingEl,
    fileInput,
    buffer: null,
    source: null,
    startedAt: 0,
    name: "",
  };

  numberEl.textContent = KEY_LABELS[index];
  hit.addEventListener("click", () => playPad(pad));
  node.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      playPad(pad);
    }
  });
  fileInput.addEventListener("change", () => assignFile(pad, fileInput.files[0]));

  node.addEventListener("dragover", event => {
    event.preventDefault();
    node.classList.add("dragging");
  });
  node.addEventListener("dragleave", () => node.classList.remove("dragging"));
  node.addEventListener("drop", event => {
    event.preventDefault();
    node.classList.remove("dragging");
    assignFile(pad, event.dataTransfer.files[0]);
  });

  updatePadView(pad);
  padsEl.appendChild(node);
  return pad;
}

async function init() {
  db = await openDb();
  for (let i = 0; i < PAD_COUNT; i += 1) {
    pads.push(makePad(i));
  }

  setStatus("Click or drop audio on a pad");
  document.addEventListener("keydown", event => {
    if (event.target.matches("input, button")) return;
    const index = KEY_LABELS.indexOf(event.key);
    if (index >= 0) {
      event.preventDefault();
      playPad(pads[index]);
    }
  });

  stopAllBtn.addEventListener("click", stopAll);
  clearAllBtn.addEventListener("click", async () => {
    stopAll();
    await dbClear();
    pads.forEach(pad => {
      pad.buffer = null;
      pad.name = "";
      updatePadView(pad);
    });
    setStatus("Cleared");
  });

  await Promise.all(pads.map(restorePad));
  setStatus("12 pads ready");
}

init().catch(error => {
  console.error(error);
  setStatus("Could not start audio engine");
});
