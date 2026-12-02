/**
 * Snapshots for render requests: a labelled picture of the view, added to an item of a request
 * you can edit (or a new item made from the look). Used by the Studio; moved from the retired
 * configurator. Spec: docs/15-render-request-v2.md (snapshots).
 */
import { prepareFile, uploadFile } from "./request-files.js";
import { snapshotCaption } from "./snapshot-labels.js";

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, { credentials: "same-origin", ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** ?request=&item= from the request form: the snapshot goes straight to that item. */
export function snapshotTargetFromUrl(search = location.search) {
  const p = new URLSearchParams(search);
  return p.get("request") && p.get("item") ? { requestId: p.get("request"), itemId: p.get("item"), itemName: p.get("item_name") } : null;
}

/** Where the request form shows an item's images. */
export const itemImagesHref = (requestId, itemId) =>
  `/requests/${encodeURIComponent(requestId)}/edit#step=items&item=${encodeURIComponent(itemId)}&section=images`;

/** Upload a snapshot ({ blob }) with its label data to an item. */
export async function uploadSnapshot(shot, meta, requestId, itemId) {
  const prepared = await prepareFile(new File([shot.blob], "snapshot.png", { type: "image/png" }));
  prepared.file = new File(
    [prepared.file],
    `snapshot-${meta.body?.name ?? "view"}.${prepared.file.name.split(".").pop()}`.replace(/[^\p{L}\p{N}. -]+/gu, ""),
    { type: prepared.file.type },
  );
  return uploadFile(requestId, prepared, { kind: "snapshot", itemId, meta });
}

/**
 * Pick a request you can edit and one of its items (or a new item from this look), then save.
 * @param {{ blob: Blob }} shot
 * @param {object} meta from the caller (view, product, material, body, logo, graphic, camera)
 * @param {{ returnFocus?: HTMLElement }} [opts]
 */
export async function openSnapshotDialog(shot, meta, { returnFocus = null } = {}) {
  const dialog = el("dialog", { class: "snap-dialog", "aria-labelledby": "snap-title" });
  document.body.append(dialog);
  const url = URL.createObjectURL(shot.blob);
  const status = el("p", { class: "snap-status", role: "status", "aria-live": "polite" });
  const requestSel = el("select", { id: "snap-request" }, el("option", { value: "", text: "Loading your requests…" }));
  const itemSel = el("select", { id: "snap-item", disabled: true }, el("option", { value: "", text: "Choose a request first" }));
  const save = el("button", { type: "submit", class: "btn-add-folder", text: "Add to the request", disabled: true });

  const loadItems = async () => {
    itemSel.disabled = true;
    itemSel.replaceChildren(el("option", { value: "__new", text: "A new item from this look" }));
    if (!requestSel.value) return;
    const { items } = await api(`/requests/${encodeURIComponent(requestSel.value)}/items`);
    for (const it of items ?? []) itemSel.add(new Option([it.name || "Untitled item", it.option_label].filter(Boolean).join(" · "), it.id));
    itemSel.value = items?.[0]?.id ?? "__new";
    itemSel.disabled = false;
    save.disabled = false;
  };
  requestSel.addEventListener("change", () => loadItems().catch((e) => (status.textContent = e.message)));

  const download = el("a", { class: "btn-add-folder btn-add-folder--secondary", href: url, download: "snapshot.png", text: "Download" });
  const form = el(
    "form",
    { class: "snap-form", method: "dialog" },
    el("h2", { id: "snap-title", text: "Add this view to a render request" }),
    el("img", { class: "snap-preview", src: url, alt: "The snapshot" }),
    el("ul", { class: "snap-caption" }, snapshotCaption(meta).map((line) => el("li", { text: line }))),
    el("label", { for: "snap-request", text: "Request" }),
    requestSel,
    el("label", { for: "snap-item", text: "Item" }),
    itemSel,
    status,
    el(
      "div",
      { class: "snap-actions" },
      el("button", { type: "button", class: "btn-add-folder btn-add-folder--secondary", text: "Cancel", onclick: () => dialog.close() }),
      download,
      save,
    ),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      const requestId = requestSel.value;
      let itemId = itemSel.value;
      if (itemId === "__new") {
        const { item } = await api(`/requests/${encodeURIComponent(requestId)}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: [meta.body?.name, meta.material?.label].filter(Boolean).join(" · ") || "Snapshot",
            material_slug: meta.material?.slug ?? null,
            finish_id: meta.body?.id ?? null,
            logo_finish_id: meta.logo?.id ?? null,
            graphic_id: meta.graphic?.id ?? null,
          }),
        });
        itemId = item.id;
      }
      await uploadSnapshot(shot, meta, requestId, itemId);
      status.replaceChildren("Added. ", el("a", { href: itemImagesHref(requestId, itemId), text: "Open the item" }));
      save.textContent = "Add another";
      save.disabled = false;
    } catch (err) {
      status.textContent = err.message;
      save.disabled = false;
    }
  });
  dialog.append(form);
  dialog.addEventListener("close", () => {
    URL.revokeObjectURL(url);
    dialog.remove();
    returnFocus?.focus();
  });
  dialog.showModal();

  try {
    const { requests } = await api("/requests");
    const editable = (requests ?? []).filter((r) => r.access === "edit" && !r.archived_at && r.status !== "Delivered");
    requestSel.replaceChildren(
      el("option", { value: "", text: editable.length ? "Choose a request" : "You have no requests you can edit" }),
      ...editable.map((r) => el("option", { value: r.id, text: `${r.title}${r.status === "Draft" ? " (draft)" : ""}` })),
    );
    if (editable.length) {
      requestSel.value = editable[0].id;
      await loadItems();
    }
    requestSel.focus();
  } catch (err) {
    status.textContent = err.message;
  }
}
