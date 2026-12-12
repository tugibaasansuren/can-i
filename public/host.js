const boot = JSON.parse(document.querySelector("#boot").textContent || "{}");
const gate = document.querySelector("#gate");
const consoleEl = document.querySelector("#console");
const pinInput = document.querySelector("#pin");
const gateError = document.querySelector("#gate-error");
const queue = document.querySelector("#queue");
const audit = document.querySelector("#audit");
const filters = document.querySelector("#filters");
const logout = document.querySelector("#logout");

let source = null;
let pollTimer = 0;
let latest = null;
let filter = "all";

function showError(message) {
  gateError.hidden = !message;
  gateError.textContent = message || "";
}

function relativeTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function renderMetrics(metrics) {
  const pending = document.querySelector("#kpi-pending");
  const minted = document.querySelector("#kpi-minted");
  const blocked = document.querySelector("#kpi-blocked");
  const vault = document.querySelector("#kpi-vault");
  if (!metrics || !pending || !minted || !blocked || !vault) return;
  pending.textContent = String(metrics.pending);
  minted.textContent = String(metrics.minted);
  blocked.textContent = String(metrics.blocked);
  vault.textContent = metrics.vault;
}

function renderQueue(items) {
  queue.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No requests waiting.";
    queue.append(empty);
    return;
  }
  for (const item of items) {
    const card = document.createElement("article");
    card.className = "request-card";
    const head = document.createElement("div");
    head.className = "request-head";
    const who = document.createElement("p");
    who.className = "who";
    who.textContent = item.guestName;
    const badge = document.createElement("p");
    badge.className = "match-code";
    const caption = document.createElement("span");
    caption.textContent = "Match";
    const digits = document.createElement("strong");
    digits.textContent = item.matchCode || "";
    badge.append(caption, digits);
    head.append(who, badge);
    const title = document.createElement("h3");
    title.textContent = item.itemTitle;
    const when = document.createElement("p");
    when.className = "when";
    when.textContent = relativeTime(item.createdAt);
    const actions = document.createElement("div");
    actions.className = "request-actions";
    const approve = document.createElement("button");
    approve.type = "button";
    approve.className = "approve";
    approve.textContent = "Approve (1-view / 1h)";
    approve.addEventListener("click", () => {
      void decide(item.id, "approve", actions);
    });
    const deny = document.createElement("button");
    deny.type = "button";
    deny.className = "deny";
    deny.textContent = "Deny";
    deny.addEventListener("click", () => {
      void decide(item.id, "deny", actions);
    });
    actions.append(approve, deny);
    card.append(head, title, when, actions);
    queue.append(card);
  }
}

function labelFor(kind) {
  switch (kind) {
    case "share_minted":
      return "Link minted";
    case "approval_requested":
      return "Requested";
    case "approved":
      return "Approved";
    case "denied":
      return "Denied";
    case "blocked":
      return "Blocked";
    default:
      return kind;
  }
}

function renderAudit(events) {
  const visible = filter === "all" ? events : events.filter((event) => event.kind === filter);
  audit.replaceChildren();
  if (!visible.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No activity yet.";
    audit.append(empty);
    return;
  }
  for (const event of visible) {
    const item = document.createElement("li");
    const kind = document.createElement("span");
    kind.className = `kind ${event.kind}`;
    kind.textContent = labelFor(event.kind);
    const summary = document.createElement("p");
    summary.textContent = event.summary;
    const when = document.createElement("time");
    when.dateTime = event.at;
    when.textContent = relativeTime(event.at);
    item.append(kind, summary, when);
    audit.append(item);
  }
}

function render(snapshot) {
  latest = snapshot;
  renderMetrics(snapshot.metrics);
  renderQueue(snapshot.queue);
  renderAudit(snapshot.audit);
}

async function refresh() {
  const response = await fetch("/api/host/session");
  if (response.status === 401 || response.status === 503) return false;
  if (!response.ok) return false;
  render(await response.json());
  return true;
}

function listen() {
  if (source) source.close();
  source = new EventSource("/api/host/events");
  source.onmessage = (event) => {
    render(JSON.parse(event.data));
  };
  source.onerror = () => {
    if (source) source.close();
    source = null;
    if (pollTimer) return;
    pollTimer = window.setInterval(() => {
      void refresh().then((opened) => {
        if (!opened) showGate();
      });
    }, 2000);
  };
}

function showGate() {
  if (source) source.close();
  source = null;
  if (pollTimer) window.clearInterval(pollTimer);
  pollTimer = 0;
  consoleEl.hidden = true;
  gate.hidden = false;
}

function showConsole() {
  gate.hidden = true;
  consoleEl.hidden = false;
  listen();
  void loadHouseCode();
}

async function loadHouseCode() {
  const response = await fetch("/api/host/house-code");
  if (response.status === 401 || response.status === 503) {
    showGate();
    return;
  }
  if (!response.ok) return;
  const data = await response.json();
  paintHouseCode(data);
}

function paintHouseCode(data) {
  const value = document.querySelector("#house-code-value");
  const copy = document.querySelector("#copy-qr");
  if (value) value.textContent = data.houseCode || "";
  if (copy) copy.dataset.url = data.qrUrl || "";
}

async function decide(requestId, action, actions) {
  for (const button of actions.querySelectorAll("button")) button.disabled = true;
  const response = await fetch("/api/host/decide", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId, action }),
  });
  if (response.status === 401) {
    showGate();
    return;
  }
  if (!response.ok) {
    for (const button of actions.querySelectorAll("button")) button.disabled = false;
    return;
  }
  render(await response.json());
}

filters.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-filter]");
  if (!button) return;
  filter = button.dataset.filter || "all";
  for (const item of filters.querySelectorAll("button")) item.classList.toggle("on", item === button);
  if (latest) renderAudit(latest.audit);
});

gate.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!boot.pinConfigured) {
    showError("Set HOST_PIN on the server first.");
    return;
  }
  void unlock(pinInput.value);
});

async function unlock(pin) {
  showError("");
  const response = await fetch("/api/host/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    showError(data.error || "That PIN does not open the console.");
    return;
  }
  pinInput.value = "";
  const opened = await refresh();
  if (opened) showConsole();
}

const copyQr = document.querySelector("#copy-qr");
const rotateCode = document.querySelector("#rotate-code");
const houseNote = document.querySelector("#house-code-note");

copyQr.addEventListener("click", async () => {
  const url = copyQr.dataset.url || "";
  const restore = () => {
    window.setTimeout(() => {
      copyQr.textContent = "Copy QR Link";
    }, 1600);
  };
  try {
    await navigator.clipboard.writeText(url);
    copyQr.textContent = "Copied";
  } catch {
    copyQr.textContent = "Copy failed";
  }
  restore();
});

rotateCode.addEventListener("click", () => {
  void rotateHouseCode();
});

async function rotateHouseCode() {
  rotateCode.disabled = true;
  houseNote.hidden = true;
  try {
    const response = await fetch("/api/host/house-code/rotate", { method: "POST" });
    if (response.status === 401) {
      showGate();
      return;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      houseNote.hidden = false;
      houseNote.textContent = data.error || "Could not rotate the house code.";
      return;
    }
    paintHouseCode(data);
    houseNote.hidden = false;
    houseNote.textContent = "Guests need this code. Older guest sessions are signed out.";
  } finally {
    rotateCode.disabled = false;
  }
}

logout.addEventListener("click", () => {
  void fetch("/api/host/logout", { method: "POST" }).finally(() => {
    showGate();
  });
});

if (boot.pinConfigured) {
  void refresh().then((opened) => {
    if (opened) showConsole();
  });
}
