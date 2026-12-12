import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Config } from "./config.ts";

export const HOST_COOKIE = "cani_host";
export const GUEST_COOKIE = "cani_guest";
export const CLAIM_COOKIE = "cani_claim";

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "x-frame-options": "DENY",
};

export class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    headers: Record<string, string> = {},
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = status;
    this.headers = headers;
    this.details = details;
  }
}

const cookieSecret = randomBytes(32);

export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 8_192) throw new HttpError(413, "That message is too long.");
    chunks.push(buf);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extra: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    ...extra,
  });
  res.end(payload);
}

export function sendHtml(res: ServerResponse, status: number, html: string): void {
  const payload = Buffer.from(html);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "content-type": "text/html; charset=utf-8",
    "content-length": payload.length,
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function sendRedirect(res: ServerResponse, location: string, setCookie?: string): void {
  const headers: Record<string, string | number> = {
    ...SECURITY_HEADERS,
    location,
    "cache-control": "no-store",
    "content-length": 0,
  };
  if (setCookie) headers["set-cookie"] = setCookie;
  res.writeHead(302, headers);
  res.end();
}

export function sendText(
  res: ServerResponse,
  status: number,
  body: string,
  contentType: string,
): void {
  const payload = Buffer.from(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "content-type": contentType,
    "content-length": payload.length,
    "cache-control": "no-cache",
  });
  res.end(payload);
}

export function pinMatches(given: string, expected: string): boolean {
  if (!expected) return false;
  const left = createHash("sha256").update(given, "utf8").digest();
  const right = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(left, right);
}

export function mintHostCookie(): string {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  const nonce = randomBytes(16).toString("base64url");
  const body = `${exp}.${nonce}`;
  const mac = createHmac("sha256", cookieSecret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function hostCookieValid(value: string | undefined): boolean {
  if (!value) return false;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const expRaw = parts[0] ?? "";
  const nonce = parts[1] ?? "";
  const mac = parts[2] ?? "";
  const exp = Number(expRaw);
  if (!expRaw || !nonce || !mac || !Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = createHmac("sha256", cookieSecret).update(`${expRaw}.${nonce}`).digest("base64url");
  return safeEqual(mac, expected);
}

export function cookieSecure(req: IncomingMessage, config: Config): boolean {
  const proto = headerValue(req, "x-forwarded-proto").split(",")[0]?.trim() ?? "";
  return proto === "https" || config.publicUrl.startsWith("https://");
}

export function hostSessionCookie(token: string, secure: boolean): string {
  return [
    `${HOST_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=43200",
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

function guestMacKey(houseCode: string): Buffer {
  return createHmac("sha256", cookieSecret).update(`cani-guest\0${houseCode}`).digest();
}

export interface GuestPass {
  lockedName?: string;
}

export function mintGuestCookie(houseCode: string, lockedName = ""): string {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  const nonce = randomBytes(16).toString("base64url");
  const name = lockedName ? Buffer.from(lockedName, "utf8").toString("base64url") : "";
  const body = `${exp}.${nonce}.${name}`;
  const mac = createHmac("sha256", guestMacKey(houseCode)).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function readGuestPass(value: string | undefined, houseCode: string): GuestPass | null {
  if (!value || !houseCode) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const expRaw = parts[0] ?? "";
  const nonce = parts[1] ?? "";
  const name = parts[2] ?? "";
  const mac = parts[3] ?? "";
  const exp = Number(expRaw);
  if (!expRaw || !nonce || !mac || !Number.isFinite(exp) || exp < Date.now()) return null;
  const expected = createHmac("sha256", guestMacKey(houseCode)).update(`${expRaw}.${nonce}.${name}`).digest("base64url");
  if (!safeEqual(mac, expected)) return null;
  if (!name) return {};
  const lockedName = Buffer.from(name, "base64url").toString("utf8");
  if (!lockedName || lockedName.length > 40 || lockedName !== lockedName.trim()) return null;
  return { lockedName };
}

export function guestCookieValid(value: string | undefined, houseCode: string): boolean {
  return readGuestPass(value, houseCode) !== null;
}

export function guestSessionCookie(token: string, secure: boolean): string {
  return [
    `${GUEST_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=43200",
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

export function claimCookie(token: string, secure: boolean): string {
  return [
    `${CLAIM_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=3600",
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

export function clearHostCookie(secure: boolean): string {
  return [
    `${HOST_COOKIE}=`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=0",
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

function safeEqual(given: string, expected: string): boolean {
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function readCookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    return decodeURIComponent(trimmed.slice(eq + 1));
  }
  return undefined;
}

export function headerValue(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function publicBase(req: IncomingMessage, config: Config): string {
  if (config.publicUrl) return config.publicUrl;
  if (config.railwayDomain) return `https://${config.railwayDomain}`;
  const forwardedHost = headerValue(req, "x-forwarded-host").split(",")[0]?.trim() ?? "";
  const host = forwardedHost || headerValue(req, "host") || "localhost";
  const proto = headerValue(req, "x-forwarded-proto").split(",")[0]?.trim() || "http";
  return `${proto}://${host}`;
}

export function startSse(
  req: IncomingMessage,
  res: ServerResponse,
  subscribe: (write: (data: unknown) => void) => () => void,
): void {
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const write = (data: unknown) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  const stop = subscribe(write);
  const ping = setInterval(() => {
    res.write(": ping\n\n");
  }, 15_000);
  req.on("close", () => {
    clearInterval(ping);
    stop();
  });
}

export function clientIp(req: IncomingMessage): string {
  const forwarded = headerValue(req, "x-forwarded-for").split(",")[0]?.trim() ?? "";
  const ip = forwarded || req.socket.remoteAddress || "unknown";
  return ip.slice(0, 80);
}

export function tooMany(retryAfter: number): HttpError {
  return new HttpError(429, "Too many requests. Wait a moment and try again.", {
    "retry-after": String(retryAfter),
  });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
