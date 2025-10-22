const board = document.getElementById("board");
const addTextNoteButton = document.getElementById("addTextNote");
const addImageNoteButton = document.getElementById("addImageNote");
const clearBoardButton = document.getElementById("clearBoard");
const imagePicker = document.getElementById("imagePicker");
const backgroundColorInput = document.getElementById("backgroundColor");
const noteTemplate = document.getElementById("noteTemplate");

const SAVE_DEBOUNCE_MS = 200;
const MIN_WIDTH = 160;
const MIN_HEIGHT = 160;
const DEFAULT_BOARD_BACKGROUND =
  "linear-gradient(135deg, #fceabb 0%, #f8b500 100%)";
const DEFAULT_BOARD_COLOR = "#fceabb";

const state = {
  notes: new Map(),
  elements: new Map(),
  zTop: 1,
  boardColor: null,
};

const scheduleSave = createDebouncer(() => {
  const payload = {
    notes: Array.from(state.notes.values()).map((note) => ({
      id: note.id,
      type: note.type,
      text: note.text ?? "",
      dataUrl: note.dataUrl ?? "",
      x: note.x,
      y: note.y,
      w: note.w,
      h: note.h,
      z: note.z,
    })),
    zTop: state.zTop,
    boardColor: state.boardColor,
  };
  chrome.storage.local.set(payload).catch((error) => {
    console.error("Failed to save notes", error);
  });
}, SAVE_DEBOUNCE_MS);

init();

function init() {
  restoreNotes();
  addTextNoteButton.addEventListener("click", () => {
    const note = createNoteData("text");
    note.text = "";
    appendNote(note);
  });

  addImageNoteButton.addEventListener("click", () => {
    imagePicker.click();
  });

  imagePicker.addEventListener("change", handleImageSelection);

  clearBoardButton.addEventListener("click", () => {
    if (!state.notes.size) return;
    if (!confirm("全ての付箋を削除しますか？")) return;
    state.elements.forEach((element) => element.remove());
    state.notes.clear();
    state.elements.clear();
    state.zTop = 1;
    scheduleSave();
  });

  backgroundColorInput.addEventListener("input", (event) => {
    const value = event.target.value;
    state.boardColor = value;
    applyBoardColor();
    scheduleSave();
  });
}

async function restoreNotes() {
  try {
    const stored = await chrome.storage.local.get({
      notes: [],
      zTop: 1,
      boardColor: null,
    });
    state.zTop = typeof stored.zTop === "number" ? stored.zTop : 1;
    state.boardColor =
      typeof stored.boardColor === "string" && stored.boardColor
        ? stored.boardColor
        : null;
    applyBoardColor();
    backgroundColorInput.value = state.boardColor ?? DEFAULT_BOARD_COLOR;
    stored.notes.forEach((raw) => {
      const note = normalizeNote(raw);
      state.notes.set(note.id, note);
      renderNote(note);
    });
  } catch (error) {
    console.error("Failed to restore notes", error);
  }
}

function handleImageSelection(event) {
  const file = event.target.files?.[0];
  imagePicker.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = reader.result;
    if (typeof dataUrl !== "string") return;
    const note = createNoteData("image");
    note.dataUrl = dataUrl;
    appendNote(note);
  };
  reader.readAsDataURL(file);
}

function appendNote(note) {
  state.notes.set(note.id, note);
  renderNote(note);
  scheduleSave();
}

function renderNote(note) {
  const existing = state.elements.get(note.id);
  if (existing) existing.remove();

  const fragment = noteTemplate.content.cloneNode(true);
  const element = fragment.querySelector(".note");
  element.dataset.id = note.id;
  element.style.left = `${note.x}px`;
  element.style.top = `${note.y}px`;
  element.style.width = `${note.w}px`;
  element.style.height = `${note.h}px`;
  element.style.zIndex = `${note.z}`;

  const body = element.querySelector(".note-body");
  body.innerHTML = "";

  let focusTarget = element;

  if (note.type === "text") {
    const textarea = document.createElement("textarea");
    textarea.placeholder = "ここにテキストを入力";
    textarea.value = note.text ?? "";
    textarea.addEventListener("input", () => {
      note.text = textarea.value;
      scheduleSave();
    });
    body.appendChild(textarea);
    focusTarget = textarea;
  } else if (note.type === "image") {
    const img = document.createElement("img");
    img.src = note.dataUrl ?? "";
    img.alt = "画像付箋";
    body.appendChild(img);
  }

  const header = element.querySelector(".note-header");
  header.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) {
      return;
    }
    event.preventDefault();
    bringToFront(note, element);
    startDrag(event, note, element);
  });

  element.addEventListener("pointerdown", () => {
    bringToFront(note, element);
  });

  const bringFrontButton = element.querySelector(".bring-front");
  bringFrontButton.addEventListener("click", (event) => {
    event.stopPropagation();
    bringToFront(note, element);
    scheduleSave();
  });

  const deleteButton = element.querySelector(".delete");
  deleteButton.addEventListener("click", (event) => {
    event.stopPropagation();
    state.notes.delete(note.id);
    state.elements.delete(note.id);
    element.remove();
    scheduleSave();
  });

  const resizeHandle = element.querySelector(".resize-handle");
  resizeHandle.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
    startResize(event, note, element);
  });

  state.elements.set(note.id, element);
  board.appendChild(element);
  focusTarget.focus({ preventScroll: true });
}

function startDrag(pointerEvent, note, element) {
  const startX = pointerEvent.clientX;
  const startY = pointerEvent.clientY;
  const initialLeft = note.x;
  const initialTop = note.y;

  element.setPointerCapture(pointerEvent.pointerId);
  const move = (event) => {
    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;
    const newLeft = clamp(
      initialLeft + deltaX,
      0,
      Math.max(0, board.clientWidth - note.w)
    );
    const newTop = clamp(
      initialTop + deltaY,
      0,
      Math.max(0, board.clientHeight - note.h)
    );
    note.x = newLeft;
    note.y = newTop;
    element.style.left = `${note.x}px`;
    element.style.top = `${note.y}px`;
    scheduleSave();
  };

  const end = () => {
    element.removeEventListener("pointermove", move);
    element.removeEventListener("pointerup", end);
    element.removeEventListener("pointercancel", end);
    element.releasePointerCapture(pointerEvent.pointerId);
  };

  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", end);
  element.addEventListener("pointercancel", end);
}

function startResize(pointerEvent, note, element) {
  const startX = pointerEvent.clientX;
  const startY = pointerEvent.clientY;
  const initialWidth = note.w;
  const initialHeight = note.h;

  element.setPointerCapture(pointerEvent.pointerId);

  const move = (event) => {
    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;

    const newWidth = Math.max(MIN_WIDTH, initialWidth + deltaX);
    const newHeight = Math.max(MIN_HEIGHT, initialHeight + deltaY);

    const maxWidth = board.clientWidth - note.x;
    const maxHeight = board.clientHeight - note.y;

    note.w = clamp(newWidth, MIN_WIDTH, Math.max(MIN_WIDTH, maxWidth));
    note.h = clamp(newHeight, MIN_HEIGHT, Math.max(MIN_HEIGHT, maxHeight));

    element.style.width = `${note.w}px`;
    element.style.height = `${note.h}px`;
    scheduleSave();
  };

  const end = () => {
    element.removeEventListener("pointermove", move);
    element.removeEventListener("pointerup", end);
    element.removeEventListener("pointercancel", end);
    element.releasePointerCapture(pointerEvent.pointerId);
  };

  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", end);
  element.addEventListener("pointercancel", end);
}

function bringToFront(note, element) {
  state.zTop += 1;
  note.z = state.zTop;
  element.style.zIndex = `${note.z}`;
}

function applyBoardColor() {
  if (state.boardColor) {
    board.style.background = state.boardColor;
  } else {
    board.style.background = DEFAULT_BOARD_BACKGROUND;
  }
}

function createNoteData(type) {
  const noteWidth = type === "image" ? 260 : 240;
  const noteHeight = type === "image" ? 260 : 220;
  const { x, y } = randomPosition(noteWidth, noteHeight);
  return {
    id: uid(),
    type,
    text: "",
    dataUrl: "",
    x,
    y,
    w: noteWidth,
    h: noteHeight,
    z: ++state.zTop,
  };
}

function normalizeNote(raw) {
  return {
    id: raw.id ?? uid(),
    type: raw.type === "image" ? "image" : "text",
    text: raw.text ?? "",
    dataUrl: raw.dataUrl ?? "",
    x: typeof raw.x === "number" ? raw.x : 80,
    y: typeof raw.y === "number" ? raw.y : 80,
    w: typeof raw.w === "number" ? raw.w : 240,
    h: typeof raw.h === "number" ? raw.h : 220,
    z: typeof raw.z === "number" ? raw.z : ++state.zTop,
  };
}

function randomPosition(width, height) {
  const boardWidth = board.clientWidth || window.innerWidth;
  const boardHeight = board.clientHeight || window.innerHeight;
  const maxX = Math.max(0, boardWidth - width - 20);
  const maxY = Math.max(0, boardHeight - height - 20);
  return {
    x: Math.round(Math.random() * maxX + 10),
    y: Math.round(Math.random() * maxY + 10),
  };
}

function uid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `note-${Math.random().toString(36).slice(2, 10)}`;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function createDebouncer(fn, delay) {
  let timerId;
  return Object.assign(
    (...args) => {
      if (timerId) {
        clearTimeout(timerId);
      }
      timerId = setTimeout(() => {
        timerId = undefined;
        fn(...args);
      }, delay);
    },
    {
      flush: () => {
        if (!timerId) return;
        clearTimeout(timerId);
        timerId = undefined;
        fn();
      },
    }
  );
}
