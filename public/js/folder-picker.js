/**
 * "Add to folder" popover: pick one of your folders (or name a new one) and save the current look.
 * The look is { material_slug, finish_id, logo_finish_id, graphic_id } plus a `summary` line to show.
 */

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

let open = null;

function close() {
  if (!open) return;
  const { el, anchor, cleanup } = open;
  open = null;
  cleanup();
  el.remove();
  anchor.setAttribute("aria-expanded", "false");
  anchor.focus();
}

function position(el, anchor) {
  const r = anchor.getBoundingClientRect();
  const margin = 8;
  const w = Math.min(320, window.innerWidth - margin * 2);
  el.style.width = `${w}px`;
  const left = Math.min(Math.max(margin, r.left), window.innerWidth - w - margin);
  el.style.left = `${left}px`;
  const h = el.offsetHeight;
  const above = r.top - h - margin;
  el.style.top = `${above >= margin ? above : Math.min(r.bottom + margin, window.innerHeight - h - margin)}px`;
}

export function openFolderPicker(anchor, look) {
  if (open) {
    const same = open.anchor === anchor;
    close();
    if (same) return;
  }

  const el = document.createElement("div");
  el.className = "folder-picker";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Save to folder");
  el.innerHTML = `
    <p class="lumina-eyebrow">Save to folder</p>
    <p class="folder-picker__look">${esc(look.summary)}</p>
    <ul class="folder-picker__list" aria-label="Your folders"><li class="folder-picker__empty">Loading folders…</li></ul>
    <form class="folder-picker__new">
      <label class="visually-hidden" for="folder-picker-name">New folder name</label>
      <input id="folder-picker-name" name="name" maxlength="80" placeholder="New folder name" autocomplete="off" />
      <button type="submit">Create &amp; save</button>
    </form>
    <p class="folder-picker__status" role="status" aria-live="polite"></p>
  `;
  document.body.appendChild(el);
  anchor.setAttribute("aria-expanded", "true");

  const list = el.querySelector(".folder-picker__list");
  const form = el.querySelector("form");
  const status = el.querySelector(".folder-picker__status");
  const setStatus = (html, type = "") => {
    status.innerHTML = html;
    status.className = `folder-picker__status${type ? ` is-${type}` : ""}`;
  };

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  const onPointer = (e) => {
    if (!el.contains(e.target) && !anchor.contains(e.target)) close();
  };
  const onResize = () => position(el, anchor);
  document.addEventListener("keydown", onKey);
  document.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("resize", onResize);
  open = {
    el,
    anchor,
    cleanup: () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("resize", onResize);
    },
  };

  let busy = false;
  async function saveTo(folderId) {
    if (busy) return;
    busy = true;
    el.setAttribute("aria-busy", "true");
    setStatus("Saving…");
    try {
      const { folder, duplicate } = await api(`/folders/${encodeURIComponent(folderId)}/items`, {
        method: "POST",
        body: JSON.stringify({
          material_slug: look.material_slug,
          finish_id: look.finish_id,
          logo_finish_id: look.logo_finish_id,
          graphic_id: look.graphic_id,
        }),
      });
      setStatus(
        `${duplicate ? "Already in" : "Saved to"} <strong>${esc(folder.name)}</strong>
         <a href="/requests/new?folder=${encodeURIComponent(folder.id)}">Start a render request from it</a>`,
        "success",
      );
      await renderList();
    } catch (err) {
      setStatus(esc(err.message), "error");
    } finally {
      busy = false;
      el.removeAttribute("aria-busy");
      position(el, anchor);
    }
  }

  async function renderList() {
    const { folders } = await api("/folders");
    list.innerHTML = folders.length
      ? folders
          .map(
            (f) => `<li><button type="button" data-folder="${esc(f.id)}">
              <span class="folder-picker__name">${esc(f.name)}</span>
              <span class="folder-picker__count">${f.item_count} ${f.item_count === 1 ? "look" : "looks"}</span>
            </button></li>`,
          )
          .join("")
      : '<li class="folder-picker__empty">No folders yet. Name your first one below.</li>';
    position(el, anchor);
    return folders;
  }

  list.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-folder]");
    if (btn) saveTo(btn.dataset.folder);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    if (!name) {
      setStatus("Give the folder a name.", "error");
      form.name.focus();
      return;
    }
    try {
      const { folder } = await api("/folders", { method: "POST", body: JSON.stringify({ name }) });
      form.reset();
      await saveTo(folder.id);
    } catch (err) {
      setStatus(esc(err.message), "error");
    }
  });

  position(el, anchor);
  renderList()
    .then((folders) => {
      const first = folders.length ? list.querySelector("button") : form.name;
      first?.focus();
    })
    .catch((err) => {
      list.innerHTML = "";
      setStatus(esc(err.message), "error");
    });
}
