import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadConfig, type Config } from "./config.ts";
import { DemoVault, createUnavailableVault } from "./demo-vault.ts";
import { createHouseAccessRequest, decideRequest, handleGuestMessage, type ElfDeps } from "./elf.ts";
import {
  CLAIM_COOKIE,
  claimCookie,
  clearHostCookie,
  clientIp,
  cookieSecure,
  guestCookieValid,
  guestSessionCookie,
  GUEST_COOKIE,
  headerValue,
  hostCookieValid,
  hostSessionCookie,
  HttpError,
  isRecord,
  mintGuestCookie,
  mintHostCookie,
  pinMatches,
  publicBase,
  readCookie,
  readJson,
  sendHtml,
  sendJson,
  sendRedirect,
  sendText,
  startSse,
  tooMany,
  HOST_COOKIE,
} from "./http.ts";
import { SlidingWindow, type WindowLimit } from "./limit.ts";
import { logEvent } from "./log.ts";
import { createLiveVault, vaultErrorDetail } from "./op-vault.ts";
import {
  demoSharePage,
  guestPage,
  hostPage,
  notFoundPage,
  qrPage,
} from "./pages.ts";
import { catalogEntries } from "./policy.ts";
import { Store } from "./store.ts";
import type { HostSnapshot, ServiceStatus, Services, VaultProvider } from "./types.ts";

const require = createRequire(import.meta.url);
const qrcode = require("qrcode") as {
  toString: (
    text: string,
    options?: {
      type?: "svg";
      margin?: number;
      color?: { dark?: string; light?: string };
    },
  ) => Promise<string>;
};

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "../public");

const assets: Record<string, { body: string; type: string }> = {
  "/assets/app.css": { body: readFileSync(join(publicDir, "app.css"), "utf8"), type: "text/css; charset=utf-8" },
  "/assets/guest.js": { body: readFileSync(join(publicDir, "guest.js"), "utf8"), type: "text/javascript; charset=utf-8" },
  "/assets/host.js": { body: readFileSync(join(publicDir, "host.js"), "utf8"), type: "text/javascript; charset=utf-8" },
  "/assets/qr.js": { body: readFileSync(join(publicDir, "qr.js"), "utf8"), type: "text/javascript; charset=utf-8" },
  "/assets/gate.js": { body: readFileSync(join(publicDir, "gate.js"), "utf8"), type: "text/javascript; charset=utf-8" },
};

export interface AppLimits {
  chat: WindowLimit;
  mint: WindowLimit;
  host: WindowLimit;
  login: WindowLimit;
  guestAccess: WindowLimit;
}

const DEFAULT_LIMITS: AppLimits = {
  chat: { limit: 20, windowMs: 60_000 },
  mint: { limit: 8, windowMs: 10 * 60_000 },
  host: { limit: 90, windowMs: 60_000 },
  login: { limit: 5, windowMs: 15 * 60_000 },
  guestAccess: { limit: 5, windowMs: 15 * 60_000 },
};

export interface AppOptions {
  config?: Config;
  vault?: VaultProvider;
  fetchImpl?: typeof fetch;
  limits?: Partial<AppLimits>;
}

export interface ElfApp {
  server: Server;
  vault: VaultProvider;
  store: Store;
}

export async function createApp(options: AppOptions = {}): Promise<ElfApp> {
  const config = options.config ?? loadConfig();
  const fetchImpl = options.fetchImpl ?? fetch;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const vault = await resolveVault(config, options.vault);
  const store = new Store();
  const chatLimiter = new SlidingWindow(limits.chat);
  const mintLimiter = new SlidingWindow(limits.mint);
  const hostLimiter = new SlidingWindow(limits.host);
  const loginFailures = new SlidingWindow(limits.login);
  const guestCodeFailures = new SlidingWindow(limits.login);
  const guestAccessLimiter = new SlidingWindow(limits.guestAccess);
  const revokedSessions = new Set<string>();
  let houseCode = config.houseCode;
  const demoVault = vault instanceof DemoVault ? vault : null;
  let webhookState: "idle" | "ok" | "error" = "idle";

  const opStatus: ServiceStatus = vaultStatus(config, vault);

  function services(): Services {
    let webhook: ServiceStatus;
    if (!config.webhookUrl) {
      webhook = { state: "off", detail: "Not configured" };
    } else if (webhookState === "error") {
      webhook = { state: "error", detail: "Last POST failed" };
    } else if (!config.webhookSecret) {
      webhook = { state: "ready", detail: "URL set, no secret" };
    } else {
      webhook = { state: "ready", detail: "Bearer token" };
    }
    return {
      onepassword: opStatus,
      grok: config.xaiKey
        ? { state: "live", detail: config.xaiModel }
        : { state: "fallback", detail: "Built-in replies" },
      webhook,
    };
  }

  function vaultLabel(): string {
    if (opStatus.state === "error") return "Down";
    if (opStatus.state === "live") return "Isolated";
    return "Demo";
  }

  function hostSnapshot(): HostSnapshot {
    return {
      queue: store.queue(),
      audit: store.audit(),
      services: services(),
      metrics: store.metrics(vaultLabel()),
    };
  }

  function deps(base: string, ip: string): ElfDeps {
    return {
      config,
      vault,
      store,
      fetchImpl,
      publicBase: base,
      onWebhook(result) {
        if (result === "ok") webhookState = "ok";
        if (result === "error") webhookState = "error";
      },
      allowMint: () => mintLimiter.attempt(ip).ok,
    };
  }

  function bearerToken(req: IncomingMessage): string {
    const match = /^Bearer\s+(\S+)$/i.exec(headerValue(req, "authorization"));
    return match?.[1] ?? "";
  }

  function botAuthorized(req: IncomingMessage): boolean {
    return pinMatches(bearerToken(req), config.approvalSecret);
  }

  function assertHostOrBot(req: IncomingMessage): void {
    if (botAuthorized(req)) {
      const pace = hostLimiter.attempt(clientIp(req));
      if (!pace.ok) throw tooMany(pace.retryAfter);
      return;
    }
    assertHost(req);
  }

  function assertHost(req: IncomingMessage): void {
    if (!config.hostPin) {
      throw new HttpError(503, "Set HOST_PIN before opening the host console.");
    }
    const pace = hostLimiter.attempt(clientIp(req));
    if (!pace.ok) throw tooMany(pace.retryAfter);
    const token = readCookie(req, HOST_COOKIE);
    if (token && revokedSessions.has(token)) {
      throw new HttpError(401, "Sign in to open the console.");
    }
    if (hostCookieValid(token)) return;
    throw new HttpError(401, "Sign in to open the console.");
  }

  function guardHost(req: IncomingMessage): void {
    const pace = hostLimiter.attempt(clientIp(req));
    if (!pace.ok) throw tooMany(pace.retryAfter);
  }

  const server = createServer((req, res) => {
    void route(req, res).catch((error: unknown) => {
      if (res.headersSent) return;
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message, ...error.details }, error.headers);
        return;
      }
      logEvent("request_error", { errorName: error instanceof Error ? error.name : "Error" });
      sendJson(res, 500, { error: "Something went wrong. Try again." });
    });
  });

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";

    if (method === "GET" && path === "/health") {
      sendJson(res, 200, {
        ok: true,
        demo: config.demo && vault.mode === "demo",
        vault: vault.vaultName,
        vaultState: opStatus.state,
        grok: Boolean(config.xaiKey),
        webhook: Boolean(config.webhookUrl),
      });
      return;
    }

    const asset = method === "GET" ? assets[path] : undefined;
    if (asset) {
      sendText(res, 200, asset.body, asset.type);
      return;
    }

    if (method === "GET" && path === "/") {
      const presented = url.searchParams.get("code");
      if (presented !== null) {
        try {
          acceptHouseCode(clientIp(req), presented);
        } catch (error) {
          if (error instanceof HttpError && error.status === 401) {
            sendRedirect(res, "/?invalid_code=1");
            return;
          }
          throw error;
        }
        sendRedirect(
          res,
          "/",
          guestSessionCookie(mintGuestCookie(houseCode), cookieSecure(req, config)),
        );
        return;
      }
      sendHtml(res, 200, guestPage({
        demo: vault.mode === "demo",
        vault: vault.vaultName,
        unlocked: guestAuthorized(req),
        invalidCode: url.searchParams.get("invalid_code") === "1",
        locked: url.searchParams.get("locked") === "1",
      }));
      return;
    }

    if (method === "GET" && path === "/qr") {
      const guestUrl = houseEntryUrl(req);
      const svg = await qrSvg(guestUrl);
      sendHtml(res, 200, qrPage(guestUrl, svg, houseCode));
      return;
    }

    if (method === "GET" && path === "/host") {
      sendHtml(res, 200, hostPage({
        demo: vault.mode === "demo",
        pinConfigured: config.hostPin.length > 0,
        defaultPin: config.hostPin === "1225",
      }));
      return;
    }

    if (method === "GET" && path.startsWith("/demo-share/")) {
      const token = decodeURIComponent(path.slice("/demo-share/".length));
      if (!demoVault) {
        sendHtml(res, 404, notFoundPage());
        return;
      }
      sendHtml(res, 200, demoSharePage(demoVault.openShare(token)));
      return;
    }

    if (method === "GET" && path === "/api/catalog") {
      assertGuest(req);
      let listed;
      try {
        listed = await vault.listItems();
      } catch {
        throw new HttpError(503, "The guest vault isn't open.");
      }
      sendJson(res, 200, { ok: true, items: catalogEntries(listed) });
      return;
    }

    if (method === "POST" && path === "/api/chat") {
      assertGuest(req);
      const ip = clientIp(req);
      const body = await readJson(req);
      const pace = chatLimiter.attempt(ip);
      if (!pace.ok) throw tooMany(pace.retryAfter);
      if (!isRecord(body)) throw new HttpError(400, "Invalid JSON");
      const message = cleanText(body.message, 400);
      if (!message) throw new HttpError(400, "Ask for something.");
      if (typeof body.message === "string" && body.message.trim().length > 400) {
        throw new HttpError(400, "That message is too long.");
      }
      const guestName = requireGuestName(body.guestName);
      const sessionId = cleanSessionId(body.sessionId);
      const itemId = cleanItemId(body.itemId);
      const snapshot = await handleGuestMessage(deps(publicBase(req, config), ip), {
        sessionId,
        guestName,
        message,
        itemId,
      });
      sendJson(res, 200, snapshot);
      return;
    }

    const sessionEvent = path.match(/^\/api\/session\/([^/]+)\/events$/);
    if (method === "GET" && sessionEvent) {
      const sessionId = decodeURIComponent(sessionEvent[1] ?? "");
      if (!store.getSession(sessionId)) {
        sendJson(res, 404, { error: "That guest already left." });
        return;
      }
      startSse(req, res, (write) => {
        const send = () => {
          const current = store.getSession(sessionId);
          if (!current) return;
          write({ sessionId: current.id, messages: current.messages });
        };
        send();
        return store.subscribe((topic) => {
          if (topic.kind === "session" && topic.sessionId === sessionId) send();
        });
      });
      return;
    }

    const sessionPoll = path.match(/^\/api\/session\/([^/]+)$/);
    if (method === "GET" && sessionPoll) {
      const sessionId = decodeURIComponent(sessionPoll[1] ?? "");
      const session = store.getSession(sessionId);
      if (!session) {
        sendJson(res, 404, { error: "That guest already left." });
        return;
      }
      sendJson(res, 200, {
        sessionId: session.id,
        guestName: session.guestName,
        messages: session.messages,
      });
      return;
    }

    if (method === "POST" && path === "/api/guest/auth") {
      await loginGuest(req, res);
      return;
    }

    if (method === "POST" && path === "/api/guest/request-access") {
      await requestHouseAccess(req, res);
      return;
    }

    const houseAccessPoll = path.match(/^\/api\/guest\/request-access\/([^/]+)$/);
    if (houseAccessPoll && method === "GET") {
      pollHouseAccess(req, res, decodeURIComponent(houseAccessPoll[1] ?? ""));
      return;
    }

    if (method === "POST" && (path === "/api/host/login" || path === "/api/host/unlock")) {
      await loginHost(req, res);
      return;
    }

    if (method === "POST" && path === "/api/host/logout") {
      guardHost(req);
      const token = readCookie(req, HOST_COOKIE);
      if (token) {
        revokedSessions.add(token);
        if (revokedSessions.size > 2000) {
          const oldest = revokedSessions.values().next().value;
          if (oldest) revokedSessions.delete(oldest);
        }
      }
      res.setHeader("set-cookie", clearHostCookie(cookieSecure(req, config)));
      sendJson(res, 200, { ok: true });
      return;
    }

    if (path === "/api/host/session" && method === "GET") {
      assertHost(req);
      sendJson(res, 200, hostSnapshot());
      return;
    }

    if (path === "/api/host/house-code" && method === "GET") {
      assertHost(req);
      sendJson(res, 200, houseCodePayload(req));
      return;
    }

    if (path === "/api/host/house-code/rotate" && method === "POST") {
      assertHost(req);
      rotateHouseCode();
      sendJson(res, 200, houseCodePayload(req));
      return;
    }

    if (path === "/api/host/events" && method === "GET") {
      assertHost(req);
      startSse(req, res, (write) => {
        write(hostSnapshot());
        return store.subscribe((topic) => {
          if (topic.kind === "host") write(hostSnapshot());
        });
      });
      return;
    }

    const requestList = path === "/api/requests";
    if (requestList && method === "GET") {
      assertHostOrBot(req);
      sendJson(res, 200, { ok: true, requests: store.listRequests() });
      return;
    }

    const requestStatus = path.match(/^\/api\/requests\/([^/]+)\/status$/);
    if (requestStatus && method === "GET") {
      assertGuest(req);
      sendJson(res, 200, requestStatusPayload(decodeURIComponent(requestStatus[1] ?? "")));
      return;
    }

    const requestItem = path.match(/^\/api\/requests\/([^/]+)$/);
    if (requestItem && method === "GET") {
      assertGuest(req);
      sendJson(res, 200, requestStatusPayload(decodeURIComponent(requestItem[1] ?? "")));
      return;
    }

    const requestDecision = path.match(/^\/api\/requests\/([^/]+)\/decision$/);
    if (requestDecision && method === "POST") {
      assertHostOrBot(req);
      const requestId = decodeURIComponent(requestDecision[1] ?? "");
      const body = await readJson(req);
      if (!isRecord(body)) throw new HttpError(400, "Invalid JSON");
      const action = parseDecision(body);
      if (!requestId || requestId.length > 80 || !action) {
        throw new HttpError(400, "Choose approve or deny.");
      }
      const decidedBy = botAuthorized(req) ? "grok-bot" : "host-console";
      const result = await decideRequest(
        deps(publicBase(req, config), clientIp(req)),
        requestId,
        action,
        decidedBy,
      );
      if (!result.ok) throw new HttpError(result.status, result.error);
      sendJson(res, 200, {
        ok: true,
        id: result.id,
        status: result.status,
        guestName: result.guestName,
        itemTitle: result.itemTitle,
        expiresAt: result.expiresAt,
      });
      return;
    }

    if (path === "/api/audit" && method === "GET") {
      assertHostOrBot(req);
      sendJson(res, 200, { ok: true, logs: store.auditLogs() });
      return;
    }

    if (path === "/api/host/decide" && method === "POST") {
      assertHost(req);
      const body = await readJson(req);
      if (!isRecord(body)) throw new HttpError(400, "Invalid JSON");
      const requestId = typeof body.requestId === "string" ? body.requestId : "";
      const action = body.action === "approve" || body.action === "deny" ? body.action : null;
      if (!requestId || requestId.length > 80 || !action) throw new HttpError(400, "Choose approve or deny.");
      const result = await decideRequest(
        deps(publicBase(req, config), clientIp(req)),
        requestId,
        action,
        "host-console",
      );
      if (!result.ok) throw new HttpError(result.status, result.error);
      sendJson(res, 200, { ok: true, ...hostSnapshot() });
      return;
    }

    if (path.startsWith("/api/")) {
      sendJson(res, 404, { error: "Not on the tour." });
      return;
    }

    sendHtml(res, 404, notFoundPage());
  }

  function guestAuthorized(req: IncomingMessage): boolean {
    const host = readCookie(req, HOST_COOKIE);
    if (host && !revokedSessions.has(host) && hostCookieValid(host)) return true;
    return guestCookieValid(readCookie(req, GUEST_COOKIE), houseCode);
  }

  function assertGuest(req: IncomingMessage): void {
    if (guestAuthorized(req)) return;
    throw new HttpError(401, "House code required", {}, { codeRequired: true });
  }

  function acceptHouseCode(ip: string, presented: string): void {
    const locked = guestCodeFailures.status(ip);
    if (!locked.ok) {
      throw new HttpError(429, "Too many attempts. Try again later.", {
        "retry-after": String(locked.retryAfter),
      });
    }
    const code = presented.trim();
    if (code.length > 128 || !pinMatches(code, houseCode)) {
      const fail = guestCodeFailures.attempt(ip);
      if (!fail.ok) {
        throw new HttpError(429, "Too many attempts. Try again later.", {
          "retry-after": String(fail.retryAfter),
        });
      }
      throw new HttpError(401, "That house code doesn't match.");
    }
    guestCodeFailures.reset(ip);
  }

  function houseEntryUrl(req: IncomingMessage): string {
    return `${publicBase(req, config)}/?code=${encodeURIComponent(houseCode)}`;
  }

  function houseCodePayload(req: IncomingMessage): { ok: true; houseCode: string; qrUrl: string } {
    return { ok: true, houseCode, qrUrl: houseEntryUrl(req) };
  }

  function rotateHouseCode(): void {
    let next = houseCode;
    do {
      next = String(randomInt(1000, 10_000));
    } while (next === houseCode);
    houseCode = next;
    logEvent("house_code_rotated");
  }

  function requestStatusPayload(requestId: string): {
    ok: true;
    id: string;
    status: string;
    guestName: string;
    itemTitle: string;
    matchCode: string;
    createdAt: string;
  } {
    if (!requestId || requestId.length > 80) throw new HttpError(400, "That request is not valid.");
    const request = store.getRequest(requestId);
    if (!request) throw new HttpError(404, "That request is no longer in the queue.");
    return {
      ok: true,
      id: request.id,
      status: request.status,
      guestName: request.guestName || "Guest",
      itemTitle: request.itemTitle,
      matchCode: request.matchCode,
      createdAt: request.createdAt,
    };
  }

  function claimMatches(presented: string, expectedHash: string | undefined): boolean {
    if (!presented || !expectedHash) return false;
    const actual = createHash("sha256").update(presented).digest();
    const expected = Buffer.from(expectedHash, "hex");
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  }

  async function requestHouseAccess(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const guestName = requireGuestName(isRecord(body) ? body.guestName : undefined);
    const ip = clientIp(req);
    const pace = guestAccessLimiter.attempt(ip);
    if (!pace.ok) throw tooMany(pace.retryAfter);
    const claimToken = randomBytes(32).toString("base64url");
    const claimHash = createHash("sha256").update(claimToken).digest("hex");
    const request = createHouseAccessRequest(deps(publicBase(req, config), ip), guestName, claimHash);
    res.setHeader("set-cookie", claimCookie(claimToken, cookieSecure(req, config)));
    sendJson(res, 200, {
      ok: true,
      id: request.id,
      guestName: request.guestName,
      itemTitle: request.itemTitle,
      matchCode: request.matchCode,
      status: request.status,
    });
  }

  function pollHouseAccess(req: IncomingMessage, res: ServerResponse, requestId: string): void {
    const request = store.getRequest(requestId);
    const presented = readCookie(req, CLAIM_COOKIE) ?? "";
    if (!request || request.kind !== "house-access" || !claimMatches(presented, request.claimHash)) {
      throw new HttpError(401, "That request isn't available.");
    }
    const body = {
      ok: true,
      id: request.id,
      status: request.status,
      guestName: request.guestName,
      itemTitle: request.itemTitle,
      matchCode: request.matchCode,
      claimed: request.claimed === true,
    };
    if (request.status === "approved" && !request.claimed) {
      request.claimed = true;
      res.setHeader("set-cookie", guestSessionCookie(mintGuestCookie(houseCode), cookieSecure(req, config)));
    }
    sendJson(res, 200, body);
  }

  async function loginGuest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const code = isRecord(body) && typeof body.code === "string" ? body.code : "";
    acceptHouseCode(clientIp(req), code);
    res.setHeader("set-cookie", guestSessionCookie(mintGuestCookie(houseCode), cookieSecure(req, config)));
    sendJson(res, 200, { ok: true });
  }

  async function loginHost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!config.hostPin) throw new HttpError(503, "Set HOST_PIN before opening the host console.");
    const ip = clientIp(req);
    const pace = hostLimiter.attempt(ip);
    if (!pace.ok) throw tooMany(pace.retryAfter);
    const locked = loginFailures.status(ip);
    if (!locked.ok) {
      throw new HttpError(429, "Too many attempts. Try again later.", {
        "retry-after": String(locked.retryAfter),
      });
    }
    const body = await readJson(req);
    const pin = isRecord(body) && typeof body.pin === "string" ? body.pin : "";
    if (pin.length > 64 || !pinMatches(pin, config.hostPin)) {
      const fail = loginFailures.attempt(ip);
      if (!fail.ok) {
        throw new HttpError(429, "Too many attempts. Try again later.", {
          "retry-after": String(fail.retryAfter),
        });
      }
      throw new HttpError(401, "That PIN does not open the console.");
    }
    loginFailures.reset(ip);
    res.setHeader("set-cookie", hostSessionCookie(mintHostCookie(), cookieSecure(req, config)));
    sendJson(res, 200, { ok: true });
  }

  return { server, vault, store };
}

function parseDecision(body: Record<string, unknown>): "approve" | "deny" | null {
  const raw = typeof body.decision === "string"
    ? body.decision
    : typeof body.action === "string"
      ? body.action
      : "";
  switch (raw) {
    case "approve":
    case "approved":
      return "approve";
    case "deny":
    case "denied":
      return "deny";
    default:
      return null;
  }
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

const NAME_REQUIRED = "Please enter your name first so the host knows who's asking.";

function requireGuestName(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, NAME_REQUIRED);
  const trimmed = value.trim();
  if (!trimmed) throw new HttpError(400, NAME_REQUIRED);
  if (trimmed.length > 40) throw new HttpError(400, "That name is too long.");
  const cleaned = cleanText(trimmed, 40);
  if (!cleaned) throw new HttpError(400, NAME_REQUIRED);
  return cleaned;
}

function cleanItemId(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new HttpError(400, "That item is not valid.");
  }
  return value;
}

function cleanSessionId(value: unknown): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !SESSION_ID.test(value)) {
    throw new HttpError(400, "That session is not valid.");
  }
  return value;
}

async function resolveVault(config: Config, injected: VaultProvider | undefined): Promise<VaultProvider> {
  if (injected) return injected;
  if (config.demo) return new DemoVault();
  try {
    return await createLiveVault(config);
  } catch (error) {
    const detail = vaultErrorDetail(error);
    logEvent("vault_error", { detail });
    return createUnavailableVault(detail);
  }
}

function vaultStatus(config: Config, vault: VaultProvider): ServiceStatus {
  if (!vault.available) return { state: "error", detail: "Guest vault is not open" };
  if (vault.mode === "demo") return { state: "demo", detail: "Sample guest items" };
  return { state: "live", detail: config.vaultName };
}

async function qrSvg(guestUrl: string): Promise<string> {
  const svg = await qrcode.toString(guestUrl, {
    type: "svg",
    margin: 1,
    color: { dark: "#0a0a0b", light: "#ffffff" },
  });
  const start = svg.indexOf("<svg");
  const body = start >= 0 ? svg.slice(start) : svg;
  return body.replace(/\sstyle="[^"]*"/g, "");
}
