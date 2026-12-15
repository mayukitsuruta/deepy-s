// Coordinates are percentages of the artwork. Size is the long edge in % of its width.
const aspect = 1372 / 772;
const maxPhotos = 5;
const maxItems = 30;
const maxPhotoLength = 150000;

export function roomEntries(data, items) {
  const entries = Array.isArray(data.roomDecor) ? data.roomDecor : [];
  return entries.slice(0, maxItems + maxPhotos).filter(piece =>
    piece && (items.has(piece.id) || (Number.isInteger(piece.photo) && piece.photo >= 0 && piece.photo < maxPhotos)));
}

export function remainingItems(inventory, before, after) {
  const available = [...inventory];
  for (const piece of before) if (piece.id) available.push(piece.id);
  for (const piece of after) {
    if (!piece.id) continue;
    const index = available.indexOf(piece.id);
    if (index < 0) return null;
    available.splice(index, 1);
  }
  return available;
}

function dimensions(piece) {
  return [piece.size * Math.min(1, piece.ratio), piece.size / Math.max(1, piece.ratio)];
}

function halfExtents(piece) {
  const [w, h] = dimensions(piece);
  const radians = piece.angle * Math.PI / 180;
  const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians));
  return [(w * c + h * s) / 2, (h * c + w * s) * aspect / 2];
}

export function fitsRoom(piece, interior) {
  const [dx, dy] = halfExtents(piece);
  const { x, y } = piece;
  if (x < dx || x > 100 - dx || y < dy || y > 100 - dy) return false;
  return [interior.door, interior.light].every(([left, top, width, height]) =>
    x + dx <= left || x - dx >= left + width || y + dy <= top || y - dy >= top + height);
}

function place(piece, interior, others) {
  let best = -1;
  for (const y of [48, 72, 28, 60, 82, 38, 18]) {
    for (const x of [48, 33, 65, 20, 80, 12, 88]) {
      if (!fitsRoom({ ...piece, x, y }, interior)) continue;
      const distance = Math.min(...others.map(p => Math.hypot(p.x - x, (p.y - y) / aspect)));
      if (distance > best) {
        Object.assign(piece, { x, y });
        best = distance;
      }
      if (distance > piece.size) return;
    }
  }
  if (best < 0 && piece.size > 12) {
    Object.assign(piece, { size: 12, angle: 0 });
    place(piece, interior, []);
  }
}

export function validRoomPhoto(src) {
  return typeof src === "string" && src.length <= maxPhotoLength && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(src);
}

async function compressPhoto(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error("20MB以下のJPEG・PNG・WebPを選んでね。");
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    for (const limit of [800, 640, 480, 320]) {
      const scale = Math.min(1, limit / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL("image/jpeg", .8);
      if (validRoomPhoto(src)) return { src, ratio: image.width / image.height * .8 / .9 };
    }
    throw new Error("写真を小さくして試してね。");
  } finally {
    image.close();
  }
}

export function createRoomEditor({ dialog, items, loadPhotos, save, openItemBox }) {
  const find = id => dialog.querySelector("#room-" + id);
  const decor = find("decor"), tools = find("tools");
  const message = find("message"), editor = find("editor"), edit = find("edit");
  const light = dialog.querySelector("#house-interior-light");
  const door = dialog.querySelector("#house-interior-door");
  const fileInput = find("file");
  const selection = find("selection");
  const remove = tools.querySelector('[data-action="remove"]');
  const resize = tools.querySelector('[data-action="resize"]');
  const rotate = tools.querySelector('[data-action="rotate"]');
  let room, saved, savedPhotos, pieces, selected, drag, editing, busy;

  // Touch browsers can defer :active until the tap ends.
  for (const button of dialog.querySelectorAll(".room-action")) {
    button.addEventListener("pointerdown", event => {
      if (event.pointerType === "touch" && event.isPrimary) button.classList.add("is-pressed");
    });
    button.addEventListener("lostpointercapture", () => button.classList.remove("is-pressed"));
  }

  function status(text = "") {
    message.textContent = text;
    message.hidden = !text;
  }

  function position(node, piece) {
    const [w, h] = dimensions(piece);
    Object.assign(node.style, {
      left: piece.x + "%", top: piece.y + "%", width: w + "%", height: h * aspect + "%",
      rotate: piece.angle + "deg",
    });
  }

  // Keep the controls upright and within reach, even for a rotated piece at the screen edge.
  function positionTools(piece = selected) {
    if (!editing || !piece) return;
    const rect = decor.getBoundingClientRect();
    const [width, height] = dimensions(piece);
    const w = Math.max(64, width * rect.width / 100 + 8);
    const h = Math.max(64, height * rect.width / 100 + 8);
    const x = piece.x * rect.width / 100;
    const y = piece.y * rect.height / 100;
    const radians = piece.angle * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    Object.assign(selection.style, {
      left: x + "px", top: y + "px", width: w + "px", height: h + "px", rotate: piece.angle + "deg",
    });
    function corner(button, dx, dy) {
      const left = x + dx * c - dy * s;
      const top = y + dx * s + dy * c;
      button.style.left = Math.max(22 - rect.left, Math.min(innerWidth - rect.left - 22, left)) + "px";
      button.style.top = Math.max(22 - rect.top, Math.min(innerHeight - rect.top - 22, top)) + "px";
    }
    corner(remove, w / 2, -h / 2);
    corner(resize, -w / 2, h / 2);
    corner(rotate, w / 2, h / 2);
    resize.querySelector("svg").style.rotate = piece.angle + "deg";
  }
  new ResizeObserver(() => positionTools()).observe(decor);

  function controls() {
    tools.hidden = !selected;
    if (selected) {
      remove.title = selected.id ? "しまう" : "はずす";
      remove.setAttribute("aria-label", remove.title);
      positionTools();
    }
    Array.from(decor.children).forEach((node, i) => node.setAttribute("aria-pressed", String(pieces[i] === selected)));
    status();
  }

  function render() {
    drag = null;
    dialog.classList.toggle("is-editing", editing);
    editor.hidden = !editing;
    tools.hidden = !editing;
    edit.hidden = editing || !room.own;
    light.disabled = door.disabled = editing;
    decor.replaceChildren(...pieces.map(piece => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "room-piece" + (piece.src ? " is-photo room-print" : "");
      node.disabled = !editing;
      const image = new Image();
      image.src = piece.src || items.get(piece.id).image;
      image.alt = piece.src ? "写真" : items.get(piece.id).name;
      node.append(image);
      position(node, piece);
      node.title = "ダブルタップで最前面へ";
      node.addEventListener("click", () => { selected = piece; controls(); });
      node.addEventListener("dblclick", () => {
        pieces.splice(pieces.indexOf(piece), 1);
        pieces.push(piece);
        render();
      });
      node.addEventListener("keydown", event => {
        const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!move || !editing || busy) return;
        event.preventDefault();
        event.stopPropagation();
        selected = piece;
        controls();
        // Arrow keys can step across the same restricted areas as a drag.
        for (let step = 1; step <= 100; step++) {
          const x = piece.x + move[0] * step, y = piece.y + move[1] * step;
          if (fitsRoom({ ...piece, x, y }, room.interior)) {
            change({ x, y });
            break;
          }
        }
      });
      node.addEventListener("pointerdown", event => startDrag(event, piece, "move"));
      return node;
    }));
    if (editing) controls();
    else status();
  }

  find("items").onclick = () => {
    if (pieces.filter(piece => piece.id).length >= maxItems) return status("アイテムは30個までだよ。");
    openItemBox(saved, pieces, id => add({ id, ratio: 1 }));
  };

  function add(data) {
    selected = { ...data, size: data.id ? 12 : 16, angle: 0 };
    place(selected, room.interior, pieces);
    pieces.push(selected);
    render();
  }

  function change(fields) {
    const next = { ...selected, ...fields };
    if (!fitsRoom(next, room.interior)) return status("そこには置けないよ。ドアと灯りを避けてね。");
    Object.assign(selected, fields);
    position(decor.children[pieces.indexOf(selected)], selected);
    positionTools();
    status();
  }

  function startDrag(event, piece, mode) {
    if (!editing || busy || drag || !piece || !event.isPrimary || event.button !== 0) return;
    selected = piece;
    controls();
    const rect = decor.getBoundingClientRect();
    const cx = rect.left + piece.x * rect.width / 100;
    const cy = rect.top + piece.y * rect.height / 100;
    const dx = event.clientX - cx, dy = event.clientY - cy;
    drag = {
      pointer: event.pointerId, mode, rect, cx, cy, dx, dy,
      start: { ...piece }, distance: Math.max(1, Math.hypot(dx, dy)),
      angle: Math.atan2(dy, dx),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (!drag || drag.pointer !== event.pointerId || busy) return;
    const { mode, rect, start, cx, cy } = drag;
    const dx = event.clientX - cx, dy = event.clientY - cy;
    if (mode === "move") {
      const [halfWidth, halfHeight] = halfExtents(start);
      const x = start.x + (dx - drag.dx) * 100 / rect.width;
      const y = start.y + (dy - drag.dy) * 100 / rect.height;
      const preview = {
        ...start,
        x: Math.max(halfWidth, Math.min(100 - halfWidth, x)),
        y: Math.max(halfHeight, Math.min(100 - halfHeight, y)),
      };
      // Always follow the pointer. Keep the last legal position for release over a hotspot.
      const valid = fitsRoom(preview, room.interior);
      if (valid) Object.assign(selected, { x: preview.x, y: preview.y });
      const node = decor.children[pieces.indexOf(selected)];
      node.classList.toggle("is-crossing", !valid);
      position(node, preview);
      positionTools(preview);
    } else if (mode === "resize") {
      const size = start.size * Math.hypot(dx, dy) / drag.distance;
      change({ size: Math.max(5, Math.min(30, size)) });
    } else {
      const delta = Math.atan2(dy, dx) - drag.angle;
      change({ angle: (start.angle + delta * 180 / Math.PI) % 360 });
    }
  }

  for (const surface of [decor, tools]) {
    surface.addEventListener("pointermove", moveDrag);
    surface.addEventListener("lostpointercapture", event => {
      if (drag?.pointer !== event.pointerId) return;
      if (drag.mode === "move") {
        const node = decor.children[pieces.indexOf(selected)];
        node.classList.remove("is-crossing");
        position(node, selected);
        positionTools();
      }
      drag = null;
    });
  }
  decor.addEventListener("click", event => {
    if (event.target === decor && editing) { selected = null; controls(); }
  });
  for (const handle of [resize, rotate]) {
    handle.onpointerdown = event => startDrag(event, selected, handle.dataset.action);
    handle.onkeydown = event => {
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
      if (!selected || !step || busy) return;
      event.preventDefault();
      event.stopPropagation();
      if (handle === resize) change({ size: Math.max(5, Math.min(30, selected.size + step)) });
      else change({ angle: (selected.angle + step * 10) % 360 });
    };
  }
  remove.onclick = () => {
    if (!selected || busy) return;
    pieces.splice(pieces.indexOf(selected), 1);
    selected = null;
    render();
  };

  function setEditing(value) {
    editing = value;
    selected = null;
    pieces = saved.map(piece => ({ ...piece }));
    render();
  }
  edit.onclick = () => {
    setEditing(true);
    if (!room.session.canSave) status("ゲストの飾りは今回だけだよ。");
  };
  find("cancel").onclick = () => setEditing(false);
  dialog.addEventListener("cancel", event => {
    if (event.target !== dialog || !editing) return;
    event.preventDefault();
    if (!busy) setEditing(false);
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    room = saved = savedPhotos = pieces = selected = drag = null;
    decor.replaceChildren();
  });

  function lock(value) {
    busy = value;
    editor.inert = decor.inert = tools.inert = value;
  }

  function canAddPhoto() {
    if (!dialog.open || !room || !editing || busy || drag) return false;
    if (!room.session.canSave) {
      status("写真を飾るにはログインしてね。");
      return false;
    }
    if (pieces.filter(piece => piece.src).length >= maxPhotos) {
      status("写真は5枚までだよ。");
      return false;
    }
    return true;
  }

  find("photo").onclick = async () => {
    if (!canAddPhoto()) return;
    status();
    // macOS Photos can leave the browser pointing at a temporary export folder.
    // A fresh picker ID avoids restoring that folder ahead of the Pictures hint.
    const mac = navigator.platform.startsWith("Mac") && navigator.maxTouchPoints < 2;
    if (!mac || typeof window.showOpenFilePicker !== "function") {
      fileInput.click();
      return;
    }
    const current = room;
    let handle;
    try {
      [handle] = await window.showOpenFilePicker({
        id: "room-" + crypto.getRandomValues(new Uint32Array(1))[0],
        startIn: "pictures",
        types: [{ description: "写真", accept: {
          "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/webp": [".webp"],
        } }],
      });
    } catch (error) {
      if (error.name !== "AbortError" && current === room && canAddPhoto()) fileInput.click();
      return;
    }
    try {
      const file = await handle.getFile();
      if (current === room) await addPhoto(file);
    } catch {
      if (current === room) status("写真を読み込めませんでした。");
    }
  };
  fileInput.onchange = () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (file) addPhoto(file);
  };

  for (const type of ["dragover", "drop"]) {
    dialog.addEventListener(type, event => {
      if (!dialog.open || !editing || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      if (type === "drop" && event.dataTransfer.files.length) addPhoto(event.dataTransfer.files[0]);
    });
  }
  document.addEventListener("paste", event => {
    if (!dialog.open || !editing || !event.clipboardData) return;
    const image = Array.from(event.clipboardData.files).find(file => file.type.startsWith("image/"));
    if (!image) return;
    event.preventDefault();
    addPhoto(image);
  });

  async function addPhoto(file) {
    if (!canAddPhoto()) return;
    const current = room;
    lock(true);
    status("写真を準備中…");
    try {
      const photo = await compressPhoto(file);
      if (room === current) add(photo);
    } catch (error) {
      if (room === current) status(error.name === "Error" ? error.message : "写真を読み込めませんでした。");
    } finally {
      if (room === current) lock(false);
    }
  }

  find("save").onclick = async () => {
    if (!editing || busy) return;
    if (pieces.length === saved.length && pieces.every((piece, i) =>
      Object.keys(piece).every(key => piece[key] === saved[i][key]))) {
      setEditing(false);
      return;
    }
    const current = room;
    lock(true);
    status("保存中…");
    // Bringing a photo to the front changes layout order, not the stored photo order.
    const photos = pieces.filter(piece => piece.src).map(piece => piece.src);
    const remaining = savedPhotos.slice();
    const indices = photos.map(src => {
      const index = remaining.indexOf(src);
      if (index >= 0) remaining[index] = null; // Match duplicate photos separately.
      return index;
    });
    const photosChanged = photos.length !== savedPhotos.length || indices.includes(-1);
    let nextPhoto = 0;
    const layout = pieces.map(({ src, ...piece }) => {
      if (src) {
        piece.photo = photosChanged ? nextPhoto : indices[nextPhoto];
        nextPhoto++;
      }
      return piece;
    });
    try {
      const result = await save(room, layout, photosChanged ? photos : null);
      if (room !== current) return;
      if (!result) throw new Error("conflict");
      room.data = result;
      if (photosChanged) savedPhotos = photos;
      saved = pieces;
      setEditing(false);
    } catch (error) {
      if (current === room) {
        status(error.message === "conflict"
          ? "持ち物か部屋が変わったよ。ページを更新してね。"
          : "保存できませんでした。もう一度試してね。");
      }
    } finally {
      if (current === room) lock(false);
    }
  };

  return async function open(current) {
    room = current;
    lock(false);
    saved = [];
    setEditing(false);
    const entries = roomEntries(current.data, items);
    let photos = [];
    if (entries.some(p => !items.has(p.id))) {
      edit.hidden = true;
      try {
        photos = await loadPhotos(current);
        if (room !== current) return;
      } catch {
        return;
      }
    }
    savedPhotos = photos;
    for (const entry of entries) {
      const { x, y, size, angle, ratio, id, photo } = entry;
      if (![x,y,size,angle,ratio].every(Number.isFinite) || size < 5 || size > 30 || ratio <= 0) continue;
      if (!items.has(id) && !validRoomPhoto(photos[photo])) continue;
      const piece = { x, y, size, angle, ratio, ...(items.has(id) ? { id } : { src: photos[photo] }) };
      // Older square frames had equal margins on all sides.
      if (piece.src && (entry.frame === "wood" || entry.frame === "berry")) piece.ratio *= .8 / .9;
      if (!fitsRoom(piece, current.interior)) place(piece, current.interior, saved);
      saved.push(piece);
    }
    setEditing(false);
  };
}
