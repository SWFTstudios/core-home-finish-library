import { initDashboardMotion, renderStats, revealRows } from "./dashboard-motion.js";
import { greetingFor, rowStatus, summarizeRequests } from "./dashboard-stats.js";
import { firstName, getMe } from "./session.js";

const API = "/api";

async function api(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    headers: { Accept: "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

let showArchived = false;

async function loadRequests(tableBody) {
  const { requests: all } = await api("/requests");
  const archived = all.filter((r) => r.archived_at);
  const requests = showArchived ? all : all.filter((r) => !r.archived_at);
  const toggle = document.getElementById("show-archived");
  if (toggle) {
    toggle.hidden = !archived.length;
    toggle.textContent = showArchived ? "Hide archived" : `Show archived (${archived.length})`;
    toggle.onclick = () => {
      showArchived = !showArchived;
      loadRequests(tableBody).catch(showError);
    };
  }
  tableBody.innerHTML = "";

  if (!requests.length) {
    tableBody.innerHTML =
      '<tr><td colspan="5" class="empty-state">No requests yet. Start one with “New render request”.</td></tr>';
    return all;
  }

  for (const req of requests) {
    const tr = document.createElement("tr");
    const title = document.createElement("td");
    // Drafts open in the form; everything else opens the read view (which links to the form).
    const a = document.createElement("a");
    a.href = req.status === "Draft" ? `/requests/${encodeURIComponent(req.id)}/edit` : `/requests/${encodeURIComponent(req.id)}`;
    a.textContent = req.title;
    title.append(a);
    const cell = (text) => {
      const td = document.createElement("td");
      td.textContent = text;
      return td;
    };
    const status = document.createElement("td");
    const pill = document.createElement("span");
    const shown = rowStatus(req);
    pill.className = `status-pill ${String(shown).toLowerCase().replace(/\s+/g, "-")}`;
    pill.textContent = shown;
    status.append(pill);
    if (req.needs_info_count) {
      const info = document.createElement("span");
      info.className = "badge dash-needs-info";
      info.textContent = `${req.needs_info_count} need${req.needs_info_count === 1 ? "s" : ""} info`;
      status.append(" ", info);
    }
    tr.append(
      title,
      cell(req.item_count ? `${req.item_count} item${req.item_count === 1 ? "" : "s"}` : req.product_type || "—"),
      status,
      cell(req.deadline || "—"),
      cell(req.updated_at || req.created_at || "—"),
    );
    tableBody.appendChild(tr);
  }
  return all;
}

function bindDashboardPage() {
  const tbody = document.getElementById("requests-body");
  if (!tbody) return;
  initDashboardMotion();
  getMe()
    .then((profile) => {
      const name = firstName(profile);
      const el = document.getElementById("dash-greeting");
      if (el && name) el.textContent = `${greetingFor()}, ${name}`;
    })
    .catch(() => {});
  loadRequests(tbody)
    .then((requests) => {
      renderStats(document.getElementById("dash-stats"), summarizeRequests(requests ?? []));
      revealRows([...tbody.querySelectorAll("tr")]);
    })
    .catch(showError);
}

function setBanner(el, message, type = "") {
  if (!el) return;
  el.textContent = message;
  el.className = `status-banner${type ? ` ${type}` : ""}`;
  el.hidden = !message;
}

function showError(err) {
  const banner = document.getElementById("page-banner");
  setBanner(banner, err.message || "Something went wrong.", "error");
}

document.addEventListener("DOMContentLoaded", () => {
  bindDashboardPage();
});
