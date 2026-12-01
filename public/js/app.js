import { initDashboardMotion, renderStats, revealRows } from "./dashboard-motion.js";
import { greetingFor, summarizeRequests } from "./dashboard-stats.js";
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

async function loadRequests(tableBody) {
  const { requests } = await api("/requests");
  tableBody.innerHTML = "";

  if (!requests.length) {
    tableBody.innerHTML =
      '<tr><td colspan="5" class="empty-state">No requests yet. Start one with “New render request”.</td></tr>';
    return requests;
  }

  for (const req of requests) {
    const tr = document.createElement("tr");
    const title = document.createElement("td");
    // Requests the viewer can edit open in the form; the read view for everyone else comes next.
    if (req.access === "edit") {
      const a = document.createElement("a");
      a.href = `/requests/${encodeURIComponent(req.id)}/edit`;
      a.textContent = req.title;
      title.append(a);
    } else {
      title.textContent = req.title;
    }
    const cell = (text) => {
      const td = document.createElement("td");
      td.textContent = text;
      return td;
    };
    const status = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = `status-pill ${String(req.status).toLowerCase().replace(/\s+/g, "-")}`;
    pill.textContent = req.status;
    status.append(pill);
    tr.append(
      title,
      cell(req.item_count ? `${req.item_count} item${req.item_count === 1 ? "" : "s"}` : req.product_type || "—"),
      status,
      cell(req.deadline || "—"),
      cell(req.updated_at || req.created_at || "—"),
    );
    tableBody.appendChild(tr);
  }
  return requests;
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
