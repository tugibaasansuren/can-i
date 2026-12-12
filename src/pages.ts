import type { DemoShareView } from "./types.ts";

const FAVICON =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#09090b"/><rect x="8" y="8" width="48" height="48" rx="14" fill="#2f81ff"/><path d="M24 30v-4a8 8 0 0 1 16 0v4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/><rect x="20" y="30" width="24" height="16" rx="4" fill="none" stroke="#fff" stroke-width="3"/><path fill="#fff" d="M46 14l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z"/></svg>`;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function head(title: string): string {
  const icon = `data:image/svg+xml,${encodeURIComponent(FAVICON)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#09090b">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="${icon}">
<link rel="stylesheet" href="/assets/app.css?v=11">
</head>`;
}

function mark(): string {
  return `<span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" width="22" height="22"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" d="M11.2 14.2V11.4a4.8 4.8 0 0 1 9.6 0v2.8"/><rect x="8.4" y="14" width="15.2" height="11.2" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="16" cy="19.4" r="1.15" fill="currentColor"/><path fill="currentColor" d="M25.2 5.4l.55 1.45 1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55z"/></svg></span>`;
}

function phoneMast(demo: boolean): string {
  const flag = demo ? `<span class="mode-pill demo-flag">Demo</span>` : "";
  return `<header class="mast">
      ${mark()}
      <div class="mast-copy">
        <h2>Can I</h2>
        <p class="tagline">Temporary guest access, powered by 1Password</p>
      </div>
      <div class="pill-row">
        <span class="mode-pill ${demo ? "demo" : "live"}">1Password Isolated</span>
        ${flag}
      </div>
    </header>`;
}

export function guestPage(boot: {
  demo: boolean;
  vault: string;
  unlocked: boolean;
  invalidCode: boolean;
  locked: boolean;
}): string {
  const bootJson = JSON.stringify({ demo: boot.demo }).replace(/</g, "\\u003c");
  const surface = boot.unlocked ? guestChat() : houseGate(boot.invalidCode, boot.locked);
  const script = boot.unlocked
    ? `<script type="application/json" id="boot">${bootJson}</script>\n<script src="/assets/guest.js?v=10"></script>`
    : `<script src="/assets/gate.js?v=11"></script>`;
  return `${head("Can I")}
<body class="app">
<main class="layout">
  <section class="story">
    <p class="kicker">Temporary guest access</p>
    <h1>Can I</h1>
    <p class="lede">Ask for Wi-Fi, logins, or access — shared safely via 1Password.</p>
    <ul class="legend">
      <li><span class="dot instant"></span><p><strong>Instant</strong> Wi-Fi, Netflix, and the house manual return a one-time link.</p></li>
      <li><span class="dot wait"></span><p><strong>Needs approval</strong> Garage, smart lock, and DoorDash wait for the host.</p></li>
      <li><span class="dot block"></span><p><strong>Out of scope</strong> Banks, brokerage, SSH, and private vaults are not connected.</p></li>
    </ul>
    <p class="story-links"><a href="/qr">QR poster</a><a href="/host">Host console</a></p>
  </section>
  <section class="phone" aria-label="${boot.unlocked ? "Guest chat" : "House code"}">
    ${phoneMast(boot.demo)}
    ${surface}
  </section>
</main>
${script}
</body>
</html>`;
}

function houseGate(invalidCode: boolean, locked: boolean): string {
  const message = locked
    ? "Too many attempts. Try again later."
    : invalidCode
      ? "That house code doesn't match."
      : "";
  const hidden = message ? "" : " hidden";
  return `<div class="gate-body">
    <form class="house-form" id="house-form" autocomplete="off">
      <h2>Enter House Code</h2>
      <p>Scan the QR poster in the home or enter the 4-digit House Code to continue.</p>
      <label class="sr" for="house-code">House Code</label>
      <input id="house-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="16" placeholder="••••" required autofocus>
      <button type="submit">Continue</button>
      <p class="gate-error" id="house-error"${hidden}>${escapeHtml(message)}</p>
    </form>
    <div class="gate-split">
      <button type="button" class="text-toggle" id="request-toggle" aria-expanded="false" aria-controls="request-form">Don't have the code? Request access from host</button>
      <form id="request-form" hidden autocomplete="off">
        <label for="request-name">Your name <span class="req" aria-hidden="true">*</span></label>
        <input id="request-name" name="guestName" maxlength="40" required placeholder="Your name (required)" autocomplete="name" enterkeyhint="send" aria-describedby="request-name-hint">
        <p class="name-hint" id="request-name-hint" hidden>Please enter your name first so the host knows who's asking.</p>
        <button type="submit" class="ghost" id="request-submit">Request House Access</button>
      </form>
      <article class="waiting gate-pending" id="request-card" hidden>
        <strong id="request-status">Waiting for host approval…</strong>
        <p class="who" id="request-who"></p>
        <div class="match-badge">
          <span>Match code</span>
          <strong id="request-code"></strong>
        </div>
      </article>
      <p class="gate-error" id="request-denied" hidden>Request denied by host</p>
    </div>
  </div>`;
}

function guestChat(): string {
  return `<form class="name-row" id="name-form" autocomplete="off">
      <label for="guest-name">Your name <span class="req" aria-hidden="true">*</span></label>
      <input id="guest-name" name="guestName" maxlength="40" required placeholder="Your name (required)" autocomplete="name" enterkeyhint="next" aria-describedby="name-hint">
      <p class="name-hint" id="name-hint" hidden>Please enter your name first so the host knows who's asking.</p>
    </form>
    <ol class="thread" id="thread" aria-live="polite">
      <li class="bubble elf">
        <p>Ask for Wi-Fi, a streaming login, or a door code. Instant items come back as a one-time link. Some requests wait for the host.</p>
      </li>
    </ol>
    <div class="chips" id="chips" aria-label="Available access"></div>
    <form class="composer" id="composer">
      <label class="sr" for="message">Message</label>
      <input id="message" name="message" maxlength="400" placeholder="Can I get the Wi-Fi?" autocomplete="off" enterkeyhint="send">
      <button type="submit">Ask</button>
    </form>`;
}

export function qrPage(guestUrl: string, svg: string, houseCode: string): string {
  const safeUrl = escapeHtml(guestUrl);
  const safeCode = escapeHtml(houseCode);
  return `${head("Can I…?")}
<body class="poster-body">
<main class="poster-wrap">
  <article class="poster">
    <p class="kicker">Can I</p>
    <h1>Can I…?</h1>
    <p class="poster-lead">Need the Wi-Fi, streaming login, or door code? Scan to ask — no app or 1Password account needed.</p>
    <ol class="steps">
      <li><span>1</span>Scan</li>
      <li><span>2</span>Ask for access</li>
      <li><span>3</span>Open your one-time 1Password link</li>
    </ol>
    <div class="qr-well"><div class="qr" role="img" aria-label="QR code for Can I">${svg}</div></div>
    <p class="house-code-badge">House Code: <strong>${safeCode}</strong></p>
    <p class="guest-url" id="guest-url">${safeUrl}</p>
    <p class="poster-foot">One-time links from the guest vault. Private vaults are not connected.</p>
  </article>
  <div class="actions">
    <button type="button" id="print">Print</button>
    <button type="button" id="copy" data-url="${safeUrl}">Copy link</button>
    <button type="button" id="theme">Print-Light</button>
    <a class="text-link" href="/">Open the chat</a>
  </div>
</main>
<script src="/assets/qr.js?v=7"></script>
</body>
</html>`;
}

export function hostPage(boot: { demo: boolean; pinConfigured: boolean; defaultPin: boolean }): string {
  const bootJson = JSON.stringify({
    demo: boot.demo,
    pinConfigured: boot.pinConfigured,
    defaultPin: boot.defaultPin,
  }).replace(/</g, "\\u003c");
  const warning = boot.defaultPin
    ? `<p class="warn-badge">Default PIN 1225 is still in use.</p>`
    : "";
  const missing = boot.pinConfigured
    ? ""
    : `<p class="hint warn">Set HOST_PIN before this console will unlock.</p>`;
  return `${head("Can I — Host Console")}
<body class="console-body">
<main class="ledger-wrap">
  <form class="gate" id="gate" autocomplete="off">
    ${mark()}
    <p class="kicker">Host</p>
    <h1>Can I — Host Console</h1>
    <p>Sign in to approve a one-time link or deny the request.</p>
    ${missing}
    ${warning}
    <label class="sr" for="pin">Host PIN</label>
    <input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="64" placeholder="Host PIN" required>
    <button type="submit">Unlock</button>
    <p class="gate-error" id="gate-error" hidden></p>
  </form>
  <section class="console" id="console" hidden>
    <header class="console-head">
      <div>
        <p class="kicker">Host</p>
        <h1>Can I — Host Console</h1>
        <p class="hint">Approve (1-view / 1h) or Deny. The guest chat updates automatically.</p>
      </div>
      <div class="console-tools">
        <a class="text-link" href="/">Guest chat</a>
        <button type="button" id="logout" class="ghost">Lock</button>
      </div>
    </header>
    ${warning}
    <section class="house-panel" id="house-panel">
      <h2>House Code</h2>
      <p class="house-code-live"><span>Active code</span> <strong id="house-code-value">————</strong></p>
      <div class="request-actions">
        <button type="button" id="copy-qr">Copy QR Link</button>
        <button type="button" id="rotate-code" class="ghost">Rotate Code</button>
      </div>
      <p class="hint" id="house-code-note" hidden></p>
    </section>
    <div class="kpis" id="kpis">
      <article><span>Pending</span><strong id="kpi-pending">0</strong></article>
      <article><span>Links Minted</span><strong id="kpi-minted">0</strong></article>
      <article><span>Blocked</span><strong id="kpi-blocked">0</strong></article>
      <article><span>Vault Status</span><strong id="kpi-vault">—</strong></article>
    </div>
    <div class="console-grid">
      <section>
        <h2>Approval queue</h2>
        <div id="queue" class="stack"></div>
      </section>
      <section>
        <h2>Audit</h2>
        <div class="filters" id="filters">
          <button type="button" data-filter="all" class="on">All</button>
          <button type="button" data-filter="share_minted">Minted</button>
          <button type="button" data-filter="blocked">Blocked</button>
          <button type="button" data-filter="approved">Approved</button>
          <button type="button" data-filter="denied">Denied</button>
        </div>
        <ol id="audit" class="audit"></ol>
      </section>
    </div>
  </section>
</main>
<script type="application/json" id="boot">${bootJson}</script>
<script src="/assets/host.js?v=10"></script>
</body>
</html>`;
}

export function demoSharePage(view: DemoShareView): string {
  let heading = "Demo share";
  let body = "<p>This link is not on file.</p>";
  if (view.state === "ready") {
    heading = view.title;
    const when = view.expiresAt ? new Date(view.expiresAt).toUTCString() : "";
    const notes = view.notes
      ? `<aside class="notes"><h2>Notes</h2><p>${escapeHtml(view.notes)}</p></aside>`
      : `<p>A live deployment opens a real <strong>share.1password.com</strong> page here. This demo never prints the password.</p>`;
    body = `<p class="seal-row"><span class="seal">View once</span><span class="badge demo">Demo link</span></p>
      <p>This was the one view. It expires ${escapeHtml(when)}.</p>
      ${notes}`;
  } else if (view.state === "spent") {
    heading = "Already opened";
    body = `<p><strong>${escapeHtml(view.title)}</strong> was a one-time link, and it has already been opened.</p>`;
  } else if (view.state === "expired") {
    heading = "Link expired";
    body = `<p><strong>${escapeHtml(view.title)}</strong> expired before it was opened.</p>`;
  } else {
    heading = "Unknown link";
    body = "<p>That share token is not recognized.</p>";
  }
  return `${head(`${heading} · Can I`)}
<body class="share-body">
<main class="share-page">
  ${mark()}
  <p class="kicker">1Password share</p>
  <h1>${escapeHtml(heading)}</h1>
  ${body}
  <p><a class="text-link" href="/">Back to Can I</a></p>
</main>
</body>
</html>`;
}

export function notFoundPage(): string {
  return `${head("Not found · Can I")}
<body class="app">
<main class="share-page">
  ${mark()}
  <h1>This page isn't available.</h1>
  <p><a class="text-link" href="/">Back to Can I</a></p>
</main>
</body>
</html>`;
}
