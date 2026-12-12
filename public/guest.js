const thread = document.querySelector("#thread");
const form = document.querySelector("#composer");
const input = document.querySelector("#message");
const nameInput = document.querySelector("#guest-name");
const nameForm = document.querySelector("#name-form");
const nameHint = document.querySelector("#name-hint");
const chips = document.querySelector("#chips");

let sessionId = sessionStorage.getItem("cani-session") || "";
let source = null;
let pollTimer = 0;
let sending = false;

const nameLocked = nameInput.readOnly || nameInput.disabled;
if (!nameLocked) {
  nameInput.value = sessionStorage.getItem("cani-name") || "";
  nameInput.addEventListener("input", () => {
    sessionStorage.setItem("cani-name", nameInput.value);
    if (trimmedName()) clearNameHint();
  });
  nameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (trimmedName()) input.focus();
    else showNameHint();
  });
}

function trimmedName() {
  return nameInput.value.trim();
}

function showNameHint() {
  if (nameLocked || !nameHint) return;
  nameInput.classList.add("missing");
  nameInput.setAttribute("aria-invalid", "true");
  nameHint.hidden = false;
  nameInput.focus();
}

function clearNameHint() {
  if (!nameHint) return;
  nameInput.classList.remove("missing");
  nameInput.removeAttribute("aria-invalid");
  nameHint.hidden = true;
}

function svg(name) {
  return document.createElementNS("http://www.w3.org/2000/svg", name);
}

function shieldIcon() {
  const icon = svg("svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "16");
  icon.setAttribute("height", "16");
  icon.setAttribute("aria-hidden", "true");
  const path = svg("path");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.7");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("d", "M12 3.5 19 6.2v5.3c0 4.2-2.8 7.2-7 8.9-4.2-1.7-7-4.7-7-8.9V6.2L12 3.5z");
  icon.append(path);
  return icon;
}

function safeUrl(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function windowLabel(windowName) {
  if (windowName === "OneHour") return "Expires in 1h";
  if (windowName === "OneDay") return "Expires in 24h";
  return "Expiring link";
}

function shareCard(share) {
  const card = document.createElement("article");
  card.className = "share-card";
  const row = document.createElement("p");
  row.className = "seal-row";
  const seal = document.createElement("span");
  seal.className = "seal";
  seal.textContent = "View once";
  const expiry = document.createElement("span");
  expiry.className = "seal time";
  expiry.textContent = windowLabel(share.window);
  row.append(seal, expiry);
  if (share.demo) {
    const badge = document.createElement("span");
    badge.className = "badge demo";
    badge.textContent = "Demo link";
    row.append(badge);
  }
  const title = document.createElement("h3");
  title.textContent = share.itemTitle;
  card.append(row, title);
  const href = safeUrl(share.url);
  if (href) {
    const actions = document.createElement("div");
    actions.className = "share-actions";
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open in 1Password →";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy-link";
    copy.textContent = "Copy link";
    copy.addEventListener("click", () => {
      const done = (label) => {
        copy.textContent = label;
        window.setTimeout(() => {
          copy.textContent = "Copy link";
        }, 1400);
      };
      if (!navigator.clipboard) {
        done("Copy failed");
        return;
      }
      navigator.clipboard.writeText(href).then(() => done("Copied"), () => done("Copy failed"));
    });
    actions.append(link, copy);
    card.append(actions);
  }
  return card;
}

function notesCard(notes) {
  const aside = document.createElement("aside");
  aside.className = "notes";
  const title = document.createElement("h3");
  title.textContent = notes.title;
  const body = document.createElement("p");
  body.textContent = notes.body;
  aside.append(title, body);
  return aside;
}

function waitingCard(pending) {
  const box = document.createElement("div");
  box.className = "waiting";
  const label = document.createElement("strong");
  label.textContent = "Waiting on host approval…";
  const detail = document.createElement("span");
  detail.textContent = pending.itemTitle;
  box.append(label, detail);
  if (pending.matchCode) {
    const badge = document.createElement("div");
    badge.className = "match-badge";
    const caption = document.createElement("span");
    caption.textContent = "Match code";
    const digits = document.createElement("strong");
    digits.textContent = pending.matchCode;
    const hint = document.createElement("p");
    hint.textContent = "Match this code with your host to verify it's you";
    badge.append(caption, digits, hint);
    box.append(badge);
  }
  return box;
}

function boundary() {
  const row = document.createElement("p");
  row.className = "boundary";
  const badge = document.createElement("span");
  badge.textContent = "Blocked at 1Password Vault Boundary";
  row.append(shieldIcon(), badge);
  return row;
}

function lockIcon() {
  const icon = svg("svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("width", "12");
  icon.setAttribute("height", "12");
  icon.setAttribute("aria-hidden", "true");
  icon.classList.add("chip-lock");
  const shackle = svg("path");
  shackle.setAttribute("d", "M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7");
  shackle.setAttribute("fill", "none");
  shackle.setAttribute("stroke", "currentColor");
  shackle.setAttribute("stroke-width", "1.4");
  shackle.setAttribute("stroke-linecap", "round");
  const body = svg("rect");
  body.setAttribute("x", "3");
  body.setAttribute("y", "7");
  body.setAttribute("width", "10");
  body.setAttribute("height", "7");
  body.setAttribute("rx", "1.5");
  body.setAttribute("fill", "none");
  body.setAttribute("stroke", "currentColor");
  body.setAttribute("stroke-width", "1.4");
  icon.append(shackle, body);
  return icon;
}

function chipButton(entry) {
  const button = document.createElement("button");
  button.type = "button";
  const instant = entry.tier === "auto-share";
  button.className = instant ? "instant" : "wait";
  button.dataset.itemId = entry.id;
  button.dataset.prompt = entry.displayName || entry.title;
  if (instant) {
    const dot = document.createElement("span");
    dot.className = "chip-dot";
    dot.setAttribute("aria-hidden", "true");
    button.append(dot);
  } else {
    button.append(lockIcon());
  }
  button.append(document.createTextNode(entry.displayName || entry.title));
  const hint = document.createElement("span");
  hint.className = "sr";
  hint.textContent = instant ? "Instant" : "Needs approval";
  button.append(hint);
  return button;
}

function pickRow(picks) {
  const row = document.createElement("div");
  row.className = "picks";
  for (const entry of picks) row.append(chipButton(entry));
  return row;
}

function bubble(message) {
  const item = document.createElement("li");
  item.className = `bubble ${message.role}`;
  if (message.kind === "blocked") item.classList.add("blocked");
  if (message.kind === "denied") item.classList.add("denied");
  if (message.kind === "blocked") item.append(boundary());
  const text = document.createElement("p");
  text.textContent = message.text;
  item.append(text);
  if (message.notes) item.append(notesCard(message.notes));
  if (message.pending && message.pending.status === "waiting") item.append(waitingCard(message.pending));
  if (message.share) item.append(shareCard(message.share));
  if (message.picks && message.picks.length) item.append(pickRow(message.picks));
  return item;
}

function typingRow() {
  const item = document.createElement("li");
  item.className = "bubble elf typing";
  item.setAttribute("aria-label", "Can I is typing");
  const dots = document.createElement("span");
  dots.className = "dots";
  for (let i = 0; i < 3; i += 1) dots.append(document.createElement("i"));
  item.append(dots);
  return item;
}

function render(messages) {
  thread.replaceChildren();
  if (!messages || messages.length === 0) return;
  for (const message of messages) thread.append(bubble(message));
  thread.scrollTop = thread.scrollHeight;
  const waiting = messages.some((message) => message.pending && message.pending.status === "waiting");
  if (waiting) startPoll();
  else stopPoll();
}

function stopPoll() {
  if (pollTimer) window.clearInterval(pollTimer);
  pollTimer = 0;
}

function startPoll() {
  if (pollTimer || !sessionId) return;
  pollTimer = window.setInterval(() => {
    void refresh();
  }, 1500);
}

async function refresh() {
  if (!sessionId) return;
  const response = await fetch(`/api/session/${encodeURIComponent(sessionId)}`);
  if (response.status === 401) {
    location.replace("/");
    return;
  }
  if (response.status === 404) {
    sessionId = "";
    sessionStorage.removeItem("cani-session");
    if (source) source.close();
    source = null;
    stopPoll();
    return;
  }
  if (!response.ok) return;
  const data = await response.json();
  render(data.messages);
}

function listen() {
  if (!sessionId || !window.EventSource) return;
  if (source) source.close();
  source = new EventSource(`/api/session/${encodeURIComponent(sessionId)}/events`);
  source.onmessage = (event) => {
    const data = JSON.parse(event.data);
    render(data.messages);
  };
  source.onerror = () => {
    if (source) source.close();
    source = null;
    startPoll();
  };
}

async function send(message, itemId) {
  const text = message.trim();
  const guestName = trimmedName();
  if (!guestName) {
    showNameHint();
    return;
  }
  if (!text || sending) return;
  sending = true;
  form.querySelector("button").disabled = true;
  thread.append(typingRow());
  thread.scrollTop = thread.scrollHeight;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: sessionId || undefined,
        guestName,
        message: text,
        itemId: itemId || undefined,
      }),
    });
    if (response.status === 401) {
      location.replace("/");
      return;
    }
    const data = await response.json();
    if (!response.ok) {
      render([{ role: "elf", kind: "error", text: data.error || "Something went wrong. Try again.", id: "err" }]);
      return;
    }
    sessionId = data.sessionId;
    sessionStorage.setItem("cani-session", sessionId);
    sessionStorage.setItem("cani-name", guestName);
    render(data.messages);
    listen();
  } finally {
    sending = false;
    form.querySelector("button").disabled = false;
    input.focus();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!trimmedName()) {
    showNameHint();
    return;
  }
  const text = input.value;
  input.value = "";
  void send(text);
});

function askFromChip(event) {
  const button = event.target.closest("button[data-item-id], button[data-prompt]");
  if (!button) return;
  if (!trimmedName()) {
    showNameHint();
    return;
  }
  void send(button.dataset.prompt || button.textContent || "", button.dataset.itemId || "");
}

chips.addEventListener("click", askFromChip);
thread.addEventListener("click", askFromChip);

async function loadCatalog() {
  const response = await fetch("/api/catalog");
  if (response.status === 401) {
    location.replace("/");
    return;
  }
  if (!response.ok) return;
  const data = await response.json();
  const items = Array.isArray(data.items) ? data.items : [];
  chips.replaceChildren();
  for (const entry of items) chips.append(chipButton(entry));
}

void loadCatalog();

if (sessionId) {
  void refresh().then(listen);
}
