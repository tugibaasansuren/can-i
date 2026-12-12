const form = document.querySelector("#house-form");
const input = document.querySelector("#house-code");
const error = document.querySelector("#house-error");

function showError(message) {
  error.hidden = !message;
  error.textContent = message || "";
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
