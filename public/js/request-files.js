/**
 * Files on a render request: drag and drop, paste (PD is used to "paste image here"), the file
 * picker and the phone camera. Images are resized in the browser (2400px, plus a 480px thumbnail)
 * before upload; PDF, AI and EPS go up as they are. Legacy office server paths are shown as text
 * with a Copy button, never as links.
 *
 *   import { mountFileDrop } from "/js/request-files.js";
 *   mountFileDrop(el, { requestId, itemId, kind: "item_image", assets, canEdit: true, onChange });
 */
import {
  FULL_MAX,
  MAX_FILE_BYTES,
  THUMB_MAX,
  fileKind,
  fitWithin,
  formatBytes,
  outputName,
  outputTypes,
} from "./image-sizing.js";
import { parseMeta, snapshotCaption } from "./snapshot-labels.js";

export const ACCEPT = "image/*,.pdf,.ai,.eps,application/pdf,application/postscript,application/illustrator";

// ---------------------------------------------------------------------------------------------
// Preparing and uploading
// ---------------------------------------------------------------------------------------------

async function encode(bitmap, size, types, quality) {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  if (types[0] === "image/jpeg") {
    // JPEG has no transparency; paint white rather than black behind it.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  for (const type of types) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    // Browsers that can't write a type hand back PNG instead; try the next one.
    if (blob && blob.type === type) return blob;
  }
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error("This browser couldn't prepare the image.");
  return png;
}

/**
 * An image ready to upload: resized to 2400px (re-encoding also drops location data from phone
 * photos) with a 480px thumbnail. PDF / AI / EPS are returned as they are.
 */
export async function prepareFile(file) {
  const kind = fileKind(file);
  if (!kind) throw new Error(`${file.name || "That file"} isn't an image, PDF, AI or EPS file.`);
  if (kind === "document") {
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is over 20 MB.`);
    return { file, thumb: null, width: null, height: null };
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`Couldn't read ${file.name || "that image"}. Save it as JPG or PNG and try again.`);
  }
  try {
    const types = outputTypes(file.type);
    const full = fitWithin(bitmap.width, bitmap.height, FULL_MAX);
    const small = fitWithin(bitmap.width, bitmap.height, THUMB_MAX);
    const fullBlob = await encode(bitmap, full, types, 0.88);
    const thumbBlob = await encode(bitmap, small, types, 0.8);
    if (fullBlob.size > MAX_FILE_BYTES) throw new Error(`${file.name} is still over 20 MB after resizing.`);
    return {
      file: new File([fullBlob], outputName(file.name, fullBlob.type), { type: fullBlob.type }),
      thumb: new File([thumbBlob], outputName(`thumb-${file.name}`, thumbBlob.type), { type: thumbBlob.type }),
      width: full.width,
      height: full.height,
    };
  } finally {
    bitmap.close?.();
  }
}

/** POST a prepared file; resolves with the saved asset. XHR rather than fetch, for upload progress. */
export function uploadFile(requestId, prepared, { kind, itemId = null, meta = null, onProgress } = {}) {
  const form = new FormData();
  form.append("kind", kind);
  if (itemId) form.append("item_id", itemId);
  if (meta) form.append("meta", JSON.stringify(meta));
  form.append("file", prepared.file, prepared.file.name);
  if (prepared.thumb) form.append("thumb", prepared.thumb, prepared.thumb.name);
  if (prepared.width) form.append("width", String(prepared.width));
  if (prepared.height) form.append("height", String(prepared.height));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/requests/${encodeURIComponent(requestId)}/assets`);
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      const body = xhr.response ?? {};
      if (xhr.status >= 200 && xhr.status < 300) resolve(body.asset ?? { id: body.id });
      else reject(new Error(body.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(form);
  });
}

async function deleteAsset(requestId, assetId) {
  const res = await fetch(`/api/requests/${encodeURIComponent(requestId)}/assets/${encodeURIComponent(assetId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't remove the file.");
}

// ---------------------------------------------------------------------------------------------
// Paste goes to the drop zone used last (or the only one on the page)
// ---------------------------------------------------------------------------------------------

const zones = new Set();
let activeZone = null;
let pasteBound = false;

function filesFromClipboard(data) {
  if (!data) return [];
  const files = [...(data.files ?? [])];
  if (files.length) return files;
  return [...(data.items ?? [])]
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter(Boolean);
}

function bindPaste() {
  if (pasteBound) return;
  pasteBound = true;
  document.addEventListener("paste", (e) => {
    const files = filesFromClipboard(e.clipboardData);
    if (!files.length) return; // text pastes into fields stay normal
    const zone = activeZone && zones.has(activeZone) ? activeZone : [...zones][0];
    if (!zone) return;
    e.preventDefault();
    zone.add(files);
  });
}

// ---------------------------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.filter(Boolean));
  return node;
}

const TYPE_LABEL = { "application/pdf": "PDF", "application/postscript": "AI / EPS" };

/** Copy to the clipboard; where the browser won't allow it, select the text so ⌘C / Ctrl+C works. */
async function copyText(text, node) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    }
  }
}

/** One saved file: thumbnail (or type badge) linking to the full file, or a legacy server path. */
function fileRow(asset, { canEdit, onDelete, announce }) {
  const li = el("li", { class: "file-row" });
  if (asset.has_file) {
    const href = `/api/assets/${encodeURIComponent(asset.id)}`;
    const preview = asset.has_thumb
      ? el("img", {
          class: "file-row__thumb",
          src: `${href}?size=thumb`,
          alt: "",
          loading: "lazy",
          decoding: "async",
          width: 96,
          height: 96,
        })
      : el("span", { class: "file-row__badge", text: TYPE_LABEL[asset.mime] ?? "File" });
    li.append(
      el(
        "a",
        { class: "file-row__open", href, target: "_blank", rel: "noopener" },
        preview,
        el("span", { class: "file-row__name", text: asset.filename || "File" }),
      ),
      el("span", {
        class: "file-row__meta",
        text: [asset.width && asset.height ? `${asset.width} × ${asset.height}` : "", formatBytes(asset.bytes)].filter(Boolean).join(" · "),
      }),
    );
    // A snapshot carries its angle and finishes.
    const caption = snapshotCaption(parseMeta(asset.meta));
    if (caption.length) li.append(el("ul", { class: "file-row__caption" }, caption.map((line) => el("li", { text: line }))));
  } else if (asset.legacy_path) {
    const code = el("code", { text: asset.legacy_path });
    const copy = el("button", {
      type: "button",
      class: "btn btn-secondary file-row__copy",
      text: "Copy",
      "aria-label": `Copy server path ${asset.legacy_path}`,
      onclick: async () =>
        announce((await copyText(asset.legacy_path, code)) ? "Path copied" : "Path selected. Press Ctrl+C or ⌘C to copy it"),
    });
    li.append(
      el("span", { class: "file-row__badge file-row__badge--path", text: "Path" }),
      el("span", { class: "file-row__path" }, code, el("span", { class: "file-row__note", text: "Office network only" })),
      copy,
    );
  }
  if (canEdit) {
    li.append(
      el("button", {
        type: "button",
        class: "file-row__remove",
        "aria-label": `Remove ${asset.filename || asset.legacy_path || "file"}`,
        text: "Remove",
        onclick: () => onDelete(asset),
      }),
    );
  }
  return li;
}

/**
 * Mount the file list and, when the viewer can edit, the drop zone. Returns { add(files), setAssets }.
 * `onChange(assets)` runs after every upload or removal.
 */
export function mountFileDrop(container, options) {
  const { requestId, itemId = null, kind = "item_image", label = "Images and files", canEdit = true, allowUpload = true, onChange } = options;
  let assets = [...(options.assets ?? [])];
  const touch = window.matchMedia?.("(pointer: coarse)").matches;

  const status = el("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
  const announce = (msg) => {
    status.textContent = "";
    requestAnimationFrame(() => (status.textContent = msg));
  };
  const list = el("ul", { class: "file-list", "aria-label": label });
  const queue = el("ul", { class: "file-queue", "aria-label": "Uploads" });

  const render = () => {
    list.replaceChildren(...assets.map((a) => fileRow(a, { canEdit, onDelete: remove, announce })));
    list.hidden = !assets.length;
  };

  async function remove(asset) {
    try {
      await deleteAsset(requestId, asset.id);
      assets = assets.filter((a) => a.id !== asset.id);
      render();
      announce(`Removed ${asset.filename || "file"}`);
      onChange?.(assets);
    } catch (err) {
      announce(err.message);
    }
  }

  let chain = Promise.resolve();
  const zone = {
    add(fileList) {
      for (const file of fileList) {
        const progress = el("progress", { max: 1, value: 0 });
        const text = el("span", { class: "file-queue__name", text: `Preparing ${file.name || "pasted image"}…` });
        const row = el("li", { class: "file-queue__row" }, text, progress);
        queue.append(row);
        // One at a time keeps phones responsive and the order predictable.
        chain = chain.then(async () => {
          try {
            const prepared = await prepareFile(file);
            text.textContent = `Uploading ${prepared.file.name}…`;
            const asset = await uploadFile(requestId, prepared, { kind, itemId, onProgress: (p) => (progress.value = p) });
            assets.push(asset);
            row.remove();
            render();
            announce(`Uploaded ${asset.filename || "file"}`);
            onChange?.(assets);
          } catch (err) {
            progress.remove();
            row.classList.add("is-error");
            text.textContent = err.message;
            row.append(el("button", { type: "button", class: "file-queue__dismiss", text: "Dismiss", onclick: () => row.remove() }));
            announce(err.message);
          }
        });
      }
    },
    setAssets(next) {
      assets = [...next];
      render();
    },
  };

  container.replaceChildren();
  container.classList.add("request-files");

  if (canEdit && allowUpload) {
    const picker = el("input", { type: "file", accept: ACCEPT, multiple: true, hidden: true, tabindex: -1 });
    picker.addEventListener("change", () => {
      zone.add([...picker.files]);
      picker.value = "";
    });
    const camera = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, tabindex: -1 });
    camera.addEventListener("change", () => {
      zone.add([...camera.files]);
      camera.value = "";
    });
    const drop = el(
      "div",
      { class: "file-drop", tabindex: 0, role: "group", "aria-label": `${label}: drop or paste files here` },
      el("p", {
        class: "file-drop__hint",
        text: touch
          ? "Add photos or files (PNG, JPG, WebP, PDF, AI, EPS up to 20 MB)."
          : "Drag files here or paste an image (PNG, JPG, WebP, PDF, AI, EPS up to 20 MB).",
      }),
      el(
        "div",
        { class: "file-drop__actions" },
        el("button", { type: "button", class: "btn", text: "Choose files", onclick: () => picker.click() }),
        touch ? el("button", { type: "button", class: "btn btn-secondary", text: "Take a photo", onclick: () => camera.click() }) : null,
      ),
      picker,
      camera,
    );
    const activate = () => (activeZone = zone);
    drop.addEventListener("focusin", activate);
    drop.addEventListener("pointerenter", activate);
    drop.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      drop.classList.add("is-over");
      activate();
    });
    drop.addEventListener("dragleave", (e) => {
      if (!drop.contains(e.relatedTarget)) drop.classList.remove("is-over");
    });
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      drop.classList.remove("is-over");
      zone.add([...(e.dataTransfer?.files ?? [])]);
    });
    zones.add(zone);
    activeZone ??= zone;
    bindPaste();
    container.append(drop, queue);
  }
  container.append(list, status);
  render();
  return zone;
}
