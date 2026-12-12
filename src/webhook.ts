import type { Config } from "./config.ts";
import { logEvent } from "./log.ts";
import type { DecidedBy } from "./types.ts";

export type WebhookEvent =
  | {
      event: "access_request.created";
      requestId: string;
      id?: string;
      guestName: string;
      itemTitle: string;
      itemId: string;
      message: string;
      matchCode: string;
      createdAt: string;
      hostConsoleUrl: string;
    }
  | {
      event: "access.auto_shared";
      guestName: string;
      itemTitle: string;
      itemId: string;
      message: string;
      expiresAt: string;
      createdAt: string;
      hostConsoleUrl: string;
    }
  | {
      event: "access.approved";
      requestId: string;
      guestName: string;
      itemTitle: string;
      itemId: string;
      decidedBy: DecidedBy;
      expiresAt?: string;
      createdAt: string;
    }
  | {
      event: "access.denied";
      requestId: string;
      guestName: string;
      itemTitle: string;
      itemId: string;
      decidedBy: DecidedBy;
      createdAt: string;
    }
  | {
      event: "access.blocked";
      guestName: string;
      message: string;
      reason: string;
      createdAt: string;
    };

const DROPPED_KEYS = new Set([
  "url",
  "share",
  "shareurl",
  "secret",
  "token",
  "password",
  "authorization",
  "pin",
]);

function requestIdOf(payload: WebhookEvent): string | undefined {
  switch (payload.event) {
    case "access_request.created":
    case "access.approved":
    case "access.denied":
      return payload.requestId;
    case "access.auto_shared":
    case "access.blocked":
      return undefined;
    default: {
      const neverEvent: never = payload;
      return neverEvent;
    }
  }
}

function payloadBody(payload: WebhookEvent): string {
  const record: Record<string, unknown> = { ...payload };
  for (const key of Object.keys(record)) {
    if (DROPPED_KEYS.has(key.toLowerCase().replace(/[_-]/g, ""))) delete record[key];
  }
  return JSON.stringify(record);
}

export async function notifyHost(
  config: Config,
  payload: WebhookEvent,
  fetchImpl: typeof fetch,
): Promise<"skipped" | "ok" | "error"> {
  if (!config.webhookUrl) return "skipped";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (config.webhookSecret) {
    headers.authorization = `Bearer ${config.webhookSecret}`;
  }
  const requestId = requestIdOf(payload);
  try {
    const response = await fetchImpl(config.webhookUrl, {
      method: "POST",
      headers,
      body: payloadBody(payload),
    });
    const fields = { status: response.status, requestId, webhookEvent: payload.event };
    if (!response.ok) {
      logEvent("webhook_failed", fields);
      return "error";
    }
    logEvent("webhook_sent", fields);
    return "ok";
  } catch {
    logEvent("webhook_failed", { status: 0, requestId, webhookEvent: payload.event });
    return "error";
  }
}
