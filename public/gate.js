const form = document.querySelector("#house-form");
const input = document.querySelector("#house-code");
const error = document.querySelector("#house-error");
const requestToggle = document.querySelector("#request-toggle");
const requestForm = document.querySelector("#request-form");
const requestName = document.querySelector("#request-name");
const requestHint = document.querySelector("#request-name-hint");
const requestCard = document.querySelector("#request-card");
const requestWho = document.querySelector("#request-who");
const requestCode = document.querySelector("#request-code");
const requestDenied = document.querySelector("#request-denied");

let pollTimer = 0;
let requestId = "";

function showError(message) {
  error.hidden = !message;
  error.textContent = message || "";
}

function showHint(message) {
  requestHint.hidden = !message;
  requestHint.textContent = message || "";
  requestName.classList.toggle("missing", Boolean(message));
  if (message) requestName.setAttribute("aria-invalid", "true");
  else requestName.removeAttribute("aria-invalid");
}

const url = new URL(window.location.href);
if (url.searchParams.has("invalid_code") || url.searchParams.has("locked") || url.searchParams.has("code")) {
  url.search = "";
  history.replaceState({}, "", `${url.pathname}${url.hash}`);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void unlock(input.value);
});

requestToggle.addEventListener("click", () => {
  const open = requestForm.hidden;
  requestForm.hidden = !open;
  requestToggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) requestName.focus();
});

requestName.addEventListener("input", () => {
  if (requestName.value.trim()) showHint("");
});

requestForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const guestName = requestName.value.trim();
  if (!guestName) {
    showHint("Please enter your name first so the host knows who's asking.");
    requestName.focus();
    return;
  }
  void requestAccess(guestName);
});

async function unlock(code) {
  showError("");
  const response = await fetch("/api/guest/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: code.trim() }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    showError(data.error || "That house code doesn't match.");
    input.focus();
    return;
  }
  location.replace("/");
}

async function requestAccess(guestName) {
  showHint("");
  requestDenied.hidden = true;
  const response = await fetch("/api/guest/request-access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ guestName }),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 400) {
    showHint(data.error || "Please enter your name first so the host knows who's asking.");
    requestName.focus();
    return;
  }
  if (!response.ok) {
    showHint(data.error || "Too many requests. Wait a moment and try again.");
    return;
  }
  requestId = data.id || "";
  requestWho.textContent = data.guestName || guestName;
  requestCode.textContent = data.matchCode || "";
  requestForm.hidden = true;
  requestToggle.hidden = true;
  requestCard.hidden = false;
  startPoll();
}

function startPoll() {
  if (pollTimer || !requestId) return;
  pollTimer = window.setInterval(() => {
    void poll();
  }, 2000);
  void poll();
}

function stopPoll() {
  if (pollTimer) window.clearInterval(pollTimer);
  pollTimer = 0;
}

async function poll() {
  if (!requestId) return;
  const response = await fetch(`/api/guest/request-access/${encodeURIComponent(requestId)}`);
  if (response.status === 401) {
    stopPoll();
    requestCard.hidden = true;
    showHint("That request isn't available.");
    return;
  }
  const data = await response.json().catch(() => ({}));
  if (data.status === "denied") {
    stopPoll();
    requestCard.hidden = true;
    requestDenied.hidden = false;
    return;
  }
  if (data.status === "approved") {
    stopPoll();
    sessionStorage.setItem("cani-name", data.guestName || requestWho.textContent || "");
    location.replace("/");
  }
}
