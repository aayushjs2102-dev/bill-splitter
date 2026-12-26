import { computeSplit, paiseToRupees, formatSummary } from "./split.js";
import { scanBillImage } from "./ocr.js";
import { ICONS } from "./icons.js";

const uid = () => Math.random().toString(36).slice(2, 9);

const state = {
  people: [
    { id: uid(), name: "Me" },
    { id: uid(), name: "Friend" },
  ],
  payerId: null,
  items: [],
  tax: 0,
  tip: 0,
  discount: 0,
  scanning: false,
};
state.payerId = state.people[0].id;

const app = document.getElementById("app");

function render() {
  const result = computeSplit(state);

  app.innerHTML = `
    <header class="app-header">
      <h1>Splittr<span class="dot">.</span></h1>
      <span class="tag">bills, among friends</span>
      <button type="button" id="theme-toggle" class="theme-toggle" title="Toggle dark mode" aria-label="Toggle dark mode">
        <span class="theme-icon theme-icon-sun">${ICONS.sun}</span>
        <span class="theme-icon theme-icon-moon">${ICONS.moon}</span>
      </button>
    </header>

    <section>
      <div class="section-head">
        <div class="icon-tile">${ICONS.users}</div>
        <h2>People</h2>
      </div>
      <div id="people"></div>
      <div class="actions-row">
        <button id="add-person" class="btn-secondary">${ICONS.userPlus}<span>Add person</span></button>
      </div>
    </section>

    <section>
      <div class="section-head">
        <div class="icon-tile">${ICONS.receipt}</div>
        <h2>Items</h2>
        ${state.items.length > 0
          ? `<button type="button" id="split-all-items" class="section-action ${isAllSplitEqually() ? "active" : ""}" title="Toggle: assign everyone to every item, or clear all">
               ${ICONS.users}<span>Split all equally</span>
             </button>`
          : ""}
      </div>
      <div id="scan-status"></div>
      <div id="items"></div>
      <div class="actions-row">
        <button id="scan-bill" class="btn-primary">${ICONS.camera}<span>Scan bill</span></button>
        <button id="add-item" class="btn-secondary">${ICONS.plus}<span>Add item</span></button>
        <input type="file" id="scan-file" accept="image/*" hidden />
      </div>
    </section>

    <section>
      <div class="section-head">
        <div class="icon-tile">${ICONS.percent}</div>
        <h2>Tax / Tip / Discount (₹)</h2>
      </div>
      <div class="fees">
        <div>
          <label>Tax</label>
          <input type="number" id="tax" inputmode="decimal" step="0.01" min="0" value="${state.tax || ""}" placeholder="0" />
        </div>
        <div>
          <label>Tip</label>
          <input type="number" id="tip" inputmode="decimal" step="0.01" min="0" value="${state.tip || ""}" placeholder="0" />
        </div>
        <div>
          <label>Discount</label>
          <input type="number" id="discount" inputmode="decimal" step="0.01" min="0" value="${state.discount || ""}" placeholder="0" />
        </div>
      </div>
    </section>

    <section id="results-section">
      <div class="section-head">
        <div class="icon-tile">${ICONS.wallet}</div>
        <h2>The tally</h2>
      </div>
      <div id="results"></div>
    </section>
  `;

  renderPeople();
  renderItems();
  renderResults(result);
  wireFees();
  document.getElementById("add-person").addEventListener("click", addPerson);
  document.getElementById("add-item").addEventListener("click", addItem);
  const splitAllItems = document.getElementById("split-all-items");
  if (splitAllItems) splitAllItems.addEventListener("click", splitAllEqually);
  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
  wireScanBill();

  if (state.scanning) showScanningState();
}

function renderPeople() {
  const host = document.getElementById("people");
  host.innerHTML = state.people
    .map(
      (p) => `
    <div class="person-row" data-id="${p.id}">
      <label class="payer-pill" title="Mark as payer">
        <input type="radio" name="payer" ${p.id === state.payerId ? "checked" : ""} />
        ${ICONS.crown}<span>payer</span>
      </label>
      <input type="text" class="person-name" value="${escapeAttr(p.name)}" placeholder="Name" />
      <button class="btn-icon danger" title="Remove">${ICONS.trash}</button>
    </div>
  `
    )
    .join("");

  host.querySelectorAll(".person-row").forEach((row) => {
    const id = row.dataset.id;
    row.querySelector(".person-name").addEventListener("input", (e) => {
      const p = state.people.find((x) => x.id === id);
      if (p) p.name = e.target.value;
      renderResults(computeSplit(state));
      syncChipNames();
    });
    row.querySelector('input[type="radio"]').addEventListener("change", () => {
      state.payerId = id;
      renderResults(computeSplit(state));
    });
    row.querySelector(".btn-icon").addEventListener("click", () => removePerson(id));
  });
}

function renderItems() {
  const host = document.getElementById("items");

  if (state.items.length === 0 && !state.scanning) {
    host.innerHTML = `
      <div class="empty-state">
        ${ICONS.receipt}
        <p>No items yet. Scan a bill or add one manually.</p>
      </div>
    `;
    return;
  }

  host.innerHTML = state.items
    .map((it, idx) => {
      const allSelected = isItemAllSplit(it);
      return `
    <div class="item" data-idx="${idx}">
      <div class="name-price">
        <input type="text" class="item-name" value="${escapeAttr(it.name)}" placeholder="Item name" />
        <input type="number" class="item-price" inputmode="decimal" step="0.01" min="0" value="${it.price || ""}" placeholder="₹" />
        <button class="btn-icon danger" title="Remove">${ICONS.trash}</button>
      </div>
      <div class="sharers">
        ${state.people
          .map(
            (p) =>
              `<span class="chip ${it.sharerIds.includes(p.id) ? "selected" : ""}" data-pid="${p.id}">
                ${ICONS.check.replace("<svg ", '<svg class="checkmark" ')}
                <span class="chip-name">${escapeHtml(p.name || "?")}</span>
              </span>`
          )
          .join("")}
        <button type="button" class="chip-action chip-split-all ${allSelected ? "active" : ""}" title="Toggle: select everyone for this item, or clear">
          ${ICONS.users}
          <span>Split equally</span>
        </button>
      </div>
    </div>
  `;
    })
    .join("");

  host.querySelectorAll(".item").forEach((el) => {
    const idx = Number(el.dataset.idx);
    el.querySelector(".item-name").addEventListener("input", (e) => {
      state.items[idx].name = e.target.value;
      renderResults(computeSplit(state));
    });
    el.querySelector(".item-price").addEventListener("input", (e) => {
      state.items[idx].price = Number(e.target.value) || 0;
      renderResults(computeSplit(state));
    });
    el.querySelector(".btn-icon").addEventListener("click", () => {
      state.items.splice(idx, 1);
      renderItems();
      renderResults(computeSplit(state));
    });
    el.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const pid = chip.dataset.pid;
        const item = state.items[idx];
        const i = item.sharerIds.indexOf(pid);
        if (i === -1) item.sharerIds.push(pid);
        else item.sharerIds.splice(i, 1);
        chip.classList.toggle("selected");
        renderResults(computeSplit(state));
      });
    });
    const splitAll = el.querySelector(".chip-split-all");
    if (splitAll) {
      splitAll.addEventListener("click", () => {
        const item = state.items[idx];
        item.sharerIds = isItemAllSplit(item)
          ? []
          : state.people.map((p) => p.id);
        renderItems();
        renderResults(computeSplit(state));
      });
    }
  });
}

// Fast path for updating chip names without full re-render.
function syncChipNames() {
  state.items.forEach((_, idx) => {
    const chips = document.querySelectorAll(`.item[data-idx="${idx}"] .chip`);
    chips.forEach((chip) => {
      const pid = chip.dataset.pid;
      const p = state.people.find((x) => x.id === pid);
      const name = chip.querySelector(".chip-name");
      if (p && name) name.textContent = p.name || "?";
    });
  });
}

function renderResults(result) {
  const host = document.getElementById("results");

  const warnings = result.unassignedItems
    .map(
      (u) => alertHTML("warn", `"${escapeHtml(u.item.name || "Unnamed item")}" has no one assigned — excluded from the split.`)
    )
    .join("");

  const rows = result.perPerson
    .map((p) => {
      const c = avatarColor(p.id);
      return `
    <div class="result-row" data-id="${p.id}">
      <div class="name">
        <div class="avatar" style="background:${c.bg};color:${c.fg}">${escapeHtml(initial(p.name))}</div>
        <span>${escapeHtml(p.name || "?")}</span>
        ${p.isPayer ? '<span class="badge">PAID</span>' : ""}
      </div>
      <div class="leader" aria-hidden="true"></div>
      <div class="amount">₹${paiseToRupees(p.owedPaise)}</div>
      <button class="copy-btn copy-one btn-secondary btn-icon" data-amt="${paiseToRupees(p.owedPaise)}" title="Copy amount">
        <span class="label-default">${ICONS.copy}</span>
        <span class="label-copied">${ICONS.check}</span>
      </button>
    </div>
  `;
    })
    .join("");

  const summary = formatSummary(result, state.people, state.payerId);

  host.innerHTML = `
    ${warnings}
    ${rows}
    <div class="total-line">
      <span>Bill total</span>
      <span class="big">₹${paiseToRupees(result.totalPaise)}</span>
    </div>
    <div class="summary-box" id="summary">${escapeHtml(summary)}</div>
    <div class="actions-row">
      <button id="copy-summary" class="copy-btn btn-primary">
        <span class="label-default">${ICONS.copy}<span>Copy summary</span></span>
        <span class="label-copied">${ICONS.check}<span>Copied</span></span>
      </button>
    </div>
  `;

  host.querySelectorAll(".copy-one").forEach((btn) => {
    btn.addEventListener("click", () => copyToClipboard(btn.dataset.amt, btn));
  });
  document.getElementById("copy-summary").addEventListener("click", (e) => {
    copyToClipboard(summary, e.currentTarget);
  });
  refreshSplitAllActive();
}

function wireFees() {
  for (const field of ["tax", "tip", "discount"]) {
    const el = document.getElementById(field);
    el.addEventListener("input", () => {
      state[field] = Number(el.value) || 0;
      renderResults(computeSplit(state));
    });
  }
}

function addPerson() {
  state.people.push({ id: uid(), name: "" });
  renderPeople();
  renderItems();
  renderResults(computeSplit(state));
}

function removePerson(id) {
  if (state.people.length <= 1) return;
  state.people = state.people.filter((p) => p.id !== id);
  if (state.payerId === id) state.payerId = state.people[0].id;
  for (const it of state.items) {
    it.sharerIds = it.sharerIds.filter((x) => x !== id);
  }
  renderPeople();
  renderItems();
  renderResults(computeSplit(state));
}

function addItem() {
  state.items.push({
    name: "",
    price: 0,
    sharerIds: state.people.map((p) => p.id),
  });
  renderItems();
  renderResults(computeSplit(state));
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
  const next = current === "dark" ? "light" : "dark";

  const apply = () => {
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("splittr-theme", next); } catch { /* storage blocked */ }
  };

  // View Transitions (Chrome 111+, Safari 18+) give us a full-viewport
  // cross-fade. Everything else gets the CSS transitions on surfaces.
  if (typeof document.startViewTransition === "function") {
    document.startViewTransition(apply);
  } else {
    apply();
  }
}

function splitAllEqually() {
  const everyone = state.people.map((p) => p.id);
  const undo = isAllSplitEqually();
  state.items.forEach((item) => {
    item.sharerIds = undo ? [] : [...everyone];
  });
  renderItems();
  renderResults(computeSplit(state));
  refreshSplitAllActive();
}

// True when every item has every person in its sharers — matches the toggle state.
function isAllSplitEqually() {
  if (state.items.length === 0 || state.people.length === 0) return false;
  return state.items.every(isItemAllSplit);
}

// True when this single item has every person in its sharers.
function isItemAllSplit(item) {
  if (state.people.length === 0) return false;
  return state.people.every((p) => item.sharerIds.includes(p.id));
}

function refreshSplitAllActive() {
  const btn = document.getElementById("split-all-items");
  if (btn) btn.classList.toggle("active", isAllSplitEqually());
}

// --- Scan bill ---

function wireScanBill() {
  const btn = document.getElementById("scan-bill");
  const input = document.getElementById("scan-file");
  btn.addEventListener("click", () => input.click());
  input.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    input.value = "";
    await runScan(file);
  });
}

async function runScan(file) {
  state.scanning = true;
  showScanningState();

  try {
    const parsed = await scanBillImage(file);
    state.scanning = false;
    applyScannedBill(parsed);
    document.getElementById("scan-status").innerHTML = alertHTML(
      "ok",
      `Found ${parsed.items.length} item${parsed.items.length === 1 ? "" : "s"}. Review the sharers below.`
    );
  } catch (err) {
    state.scanning = false;
    render();
    document.getElementById("scan-status").innerHTML = alertHTML("warn", escapeHtml(err.message));
  }
}

function showScanningState() {
  const btn = document.getElementById("scan-bill");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `${ICONS.sparkles.replace("<svg ", '<svg class="spin" ')}<span>Scanning…</span>`;
  }
  document.getElementById("scan-status").innerHTML = `
    <div class="scan-pill">
      ${ICONS.sparkles.replace("<svg ", '<svg class="spin" ')}
      <span class="pulse">AI is reading your bill…</span>
    </div>
  `;
  const items = document.getElementById("items");
  items.innerHTML = `
    ${skeletonRow()}
    ${skeletonRow()}
    ${skeletonRow()}
  `;
}

function skeletonRow() {
  return `
    <div class="skeleton-item" aria-hidden="true">
      <div class="skeleton-row">
        <div class="skel line a"></div>
        <div class="skel line b"></div>
      </div>
      <div class="skeleton-pills">
        <div class="skel pill"></div>
        <div class="skel pill"></div>
      </div>
    </div>
  `;
}

function applyScannedBill(parsed) {
  // Scanned items start with no one assigned — the user picks sharers per item
  // (or taps "Split equally" to select everyone).
  state.items = parsed.items.map((it) => ({
    name: it.name,
    price: it.price,
    sharerIds: [],
  }));
  state.tax = parsed.tax || 0;
  state.tip = parsed.tip || 0;
  state.discount = parsed.discount || 0;
  render();
}

// --- Helpers ---

async function copyToClipboard(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
  btn.classList.add("copied");
  setTimeout(() => btn.classList.remove("copied"), 1400);
}

function alertHTML(kind, msg) {
  const icon = kind === "warn" ? ICONS.warn : kind === "ok" ? ICONS.check : ICONS.sparkles;
  return `<div class="alert ${kind}">${icon}<span>${msg}</span></div>`;
}

function initial(name) {
  const trimmed = (name || "").trim();
  if (!trimmed) return "?";
  return trimmed[0].toUpperCase();
}

// Warm earth-tone avatar palette — curated, same family, lower saturation.
// Picked so no two sit awkwardly next to each other.
const AVATAR_PALETTE = [
  { bg: "#e6cfae", fg: "#5a3c1e" }, // sand
  { bg: "#d8b997", fg: "#4e311a" }, // tan
  { bg: "#e5bfaa", fg: "#5e3425" }, // dusty rose
  { bg: "#c7b593", fg: "#473722" }, // wheat
  { bg: "#b9c6a5", fg: "#364225" }, // sage
  { bg: "#c0b4c9", fg: "#443357" }, // muted lavender
  { bg: "#deb2a1", fg: "#5a2a1d" }, // terracotta hint
  { bg: "#aabcae", fg: "#2f4335" }, // pine
];
function avatarColor(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escapeAttr(s) {
  return escapeHtml(s);
}

render();
