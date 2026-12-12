import { randomUUID } from "node:crypto";

import type { Config } from "./config.ts";
import {
  approvalCopy,
  approvedCopy,
  catalogCopy,
  chatCopy,
  deniedCopy,
  duplicateCopy,
  blockedCopy,
  limitCopy,
  mintFailedCopy,
  paceCopy,
  shareCopy,
} from "./copy.ts";
import { askGrok } from "./grok.ts";
import { logEvent } from "./log.ts";
import { catalogEntries, classifyLocal, displayNameFor, shareWindowFor } from "./policy.ts";
import type { Store } from "./store.ts";
import type {
  ApprovalRequest,
  ChatMessage,
  DecidedBy,
  GuestSnapshot,
  PublicItem,
  Session,
  ShareCard,
  VaultProvider,
} from "./types.ts";
import { notifyHost, type WebhookEvent } from "./webhook.ts";

export interface ElfDeps {
  config: Config;
  vault: VaultProvider;
  store: Store;
  fetchImpl: typeof fetch;
  publicBase: string;
  onWebhook: (result: "skipped" | "ok" | "error") => void;
  allowMint: () => boolean;
}

export interface GuestInput {
  sessionId?: string;
  guestName?: string;
  message: string;
  itemId?: string;
}

const MINT_LIMIT = 8;

function cleanName(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/[\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
}

function absoluteUrl(base: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${base}${url.startsWith("/") ? url : `/${url}`}`;
}

function snapshot(session: Session): GuestSnapshot {
  return {
    sessionId: session.id,
    guestName: session.guestName,
    messages: session.messages,
  };
}

function emitWebhook(deps: ElfDeps, payload: WebhookEvent): void {
  void notifyHost(deps.config, payload, deps.fetchImpl).then(
    (result) => deps.onWebhook(result),
    () => deps.onWebhook("error"),
  );
}

function elfMessage(
  text: string,
  kind: ChatMessage["kind"],
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    id: randomUUID(),
    role: "elf",
    text,
    at: new Date().toISOString(),
    kind,
    ...extra,
  };
}

export async function handleGuestMessage(deps: ElfDeps, input: GuestInput): Promise<GuestSnapshot> {
  const message = input.message.trim();
  const guestName = cleanName(input.guestName);
  const now = new Date().toISOString();
  let session = input.sessionId ? deps.store.getSession(input.sessionId) : undefined;
  if (!session) session = deps.store.createSession(guestName, now);
  deps.store.rename(session, guestName);

  deps.store.addMessage(session, {
    id: randomUUID(),
    role: "guest",
    text: message,
    at: now,
    kind: "guest",
  });

  let items: PublicItem[] = [];
  try {
    items = await deps.vault.listItems();
  } catch {
    logEvent("vault_list_failed", { sessionId: session.id });
    deps.store.addMessage(session, elfMessage(chatCopy(session.guestName, false), "error"));
    return snapshot(session);
  }
  const local = classifyLocal(message, items);
  const pinned = input.itemId
    ? items.find((entry) => entry.id === input.itemId) ?? null
    : null;
  const grok =
    (local.type === "blocked" && local.reason === "injection") || local.type === "catalog"
      ? null
      : await askGrok(deps.config, message, items, deps.fetchImpl);

  let item: PublicItem | null = local.type === "blocked"
    ? null
    : pinned ?? (local.type === "item" ? local.item : null);
  if (!item && local.type !== "blocked" && local.type !== "catalog" && grok?.itemId) {
    item = items.find((entry) => entry.id === grok.itemId) ?? null;
  }

  const blocked =
    local.type === "blocked" ||
    (!item && local.type !== "catalog" && grok?.blocked === true);

  if (blocked) {
    const reason = local.type === "blocked" ? local.reason : "private";
    const createdAt = new Date().toISOString();
    const guest = session.guestName || "Guest";
    deps.store.record("blocked", "Blocked an out-of-scope request", {
      event: "access.blocked",
      guestName: guest,
      reason,
      createdAt,
    });
    logEvent("request_blocked", { reason, sessionId: session.id });
    emitWebhook(deps, {
      event: "access.blocked",
      guestName: guest,
      message,
      reason,
      createdAt,
    });
    deps.store.addMessage(session, elfMessage(blockedCopy(reason, session.guestName), "blocked"));
    return snapshot(session);
  }

  if (!item) {
    const picks = catalogEntries(items);
    const text = grok?.reply ?? catalogCopy(session.guestName, deps.vault.available && picks.length > 0);
    deps.store.addMessage(session, elfMessage(text, "chat", picks.length > 0 ? { picks } : {}));
    return snapshot(session);
  }

  if (item.tier === "host-approval") {
    const existing = deps.store.waitingFor(session.id, item.id);
    if (existing) {
      deps.store.addMessage(session, elfMessage(duplicateCopy(displayNameFor(item.title)), "pending", {
        pending: {
          requestId: existing.id,
          itemTitle: displayNameFor(item.title),
          status: "waiting",
          matchCode: existing.matchCode,
        },
      }));
      return snapshot(session);
    }
    const text = grok?.reply ?? approvalCopy(item, session.guestName);
    const pendingMessage = elfMessage(text, "pending", {
      pending: { requestId: "pending", itemTitle: displayNameFor(item.title), status: "waiting" },
    });
    const request = deps.store.createRequest({
      sessionId: session.id,
      messageId: pendingMessage.id,
      guestName: session.guestName || "Guest",
      itemId: item.id,
      itemTitle: item.title,
      guestMessage: message,
      createdAt: new Date().toISOString(),
    });
    pendingMessage.pending = {
      requestId: request.id,
      itemTitle: displayNameFor(item.title),
      status: "waiting",
      matchCode: request.matchCode,
    };
    deps.store.addMessage(session, pendingMessage);
    deps.store.record("approval_requested", `${request.guestName} asked for ${item.title}`, {
      event: "access_request.created",
      itemTitle: item.title,
      guestName: request.guestName,
      requestId: request.id,
      matchCode: request.matchCode,
      createdAt: request.createdAt,
    });
    logEvent("approval_requested", { item: item.title, requestId: request.id });
    emitWebhook(deps, {
      event: "access_request.created",
      requestId: request.id,
      guestName: request.guestName,
      itemTitle: item.title,
      itemId: item.id,
      message,
      matchCode: request.matchCode,
      createdAt: request.createdAt,
      hostConsoleUrl: `${deps.publicBase}/host`,
    });
    return snapshot(session);
  }

  if (session.mints >= MINT_LIMIT) {
    deps.store.addMessage(session, elfMessage(limitCopy(), "chat"));
    return snapshot(session);
  }
  if (!deps.allowMint()) {
    deps.store.addMessage(session, elfMessage(paceCopy(), "chat"));
    return snapshot(session);
  }

  const card = await mintCard(deps, item, shareWindowFor(item.tier));
  if (!card) {
    deps.store.addMessage(session, elfMessage(mintFailedCopy(displayNameFor(item.title)), "error"));
    return snapshot(session);
  }
  session.mints += 1;
  const mintedAt = new Date().toISOString();
  const guest = session.guestName || "Guest";
  deps.store.record("share_minted", `Minted a view-once link for ${item.title}`, {
    event: "access.auto_shared",
    itemTitle: item.title,
    guestName: guest,
    createdAt: mintedAt,
  });
  logEvent("share_minted", { item: item.title, window: card.window, demo: card.demo });
  emitWebhook(deps, {
    event: "access.auto_shared",
    guestName: guest,
    itemTitle: item.title,
    itemId: item.id,
    message,
    expiresAt: card.expiresAt,
    createdAt: mintedAt,
    hostConsoleUrl: `${deps.publicBase}/host`,
  });
  card.itemTitle = displayNameFor(item.title);
  deps.store.addMessage(session, elfMessage(grok?.reply ?? shareCopy(item, session.guestName), "share", {
    share: card,
    notes: item.publicNotes ? { title: displayNameFor(item.title), body: item.publicNotes } : undefined,
  }));
  return snapshot(session);
}

function decideHouseAccess(
  deps: ElfDeps,
  request: ApprovalRequest,
  action: "approve" | "deny",
  decidedBy: DecidedBy,
): DecisionOutcome {
  const decidedAt = new Date().toISOString();
  const guestName = request.guestName || "Guest";
  if (action === "deny") {
    request.status = "denied";
    deps.store.record("denied", `Declined house access for ${guestName}`, {
      event: "access.denied",
      itemTitle: request.itemTitle,
      guestName,
      requestId: request.id,
      decidedBy,
      matchCode: request.matchCode,
      createdAt: decidedAt,
    });
    logEvent("request_denied", { item: request.itemTitle, requestId: request.id });
    emitWebhook(deps, {
      event: "access.denied",
      requestId: request.id,
      guestName,
      itemTitle: request.itemTitle,
      itemId: request.itemId,
      decidedBy,
      createdAt: decidedAt,
    });
    return {
      ok: true,
      id: request.id,
      status: "denied",
      guestName,
      itemTitle: request.itemTitle,
      expiresAt: null,
    };
  }
  request.status = "approved";
  deps.store.record("approved", `Approved house access for ${guestName}`, {
    event: "access.approved",
    itemTitle: request.itemTitle,
    guestName,
    requestId: request.id,
    decidedBy,
    matchCode: request.matchCode,
    createdAt: decidedAt,
  });
  logEvent("request_approved", { item: request.itemTitle, requestId: request.id });
  emitWebhook(deps, {
    event: "access.approved",
    requestId: request.id,
    guestName,
    itemTitle: request.itemTitle,
    itemId: request.itemId,
    decidedBy,
    createdAt: decidedAt,
  });
  return {
    ok: true,
    id: request.id,
    status: "approved",
    guestName,
    itemTitle: request.itemTitle,
    expiresAt: null,
  };
}

async function mintCard(
  deps: ElfDeps,
  item: PublicItem,
  window: "OneHour" | "OneDay",
): Promise<ShareCard | null> {
  try {
    const minted = await deps.vault.mintShare(item, window);
    return {
      url: absoluteUrl(deps.publicBase, minted.url),
      itemTitle: minted.itemTitle,
      expiresAt: minted.expiresAt,
      oneTimeOnly: true,
      demo: minted.demo,
      window: minted.window,
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    logEvent("share_failed", { item: item.title, errorName: name });
    return null;
  }
}

export const HOUSE_ACCESS_ID = "house-access";
export const HOUSE_ACCESS_TITLE = "House Access (Entry Gate)";

export function createHouseAccessRequest(
  deps: ElfDeps,
  guestName: string,
  claimHash: string,
): ApprovalRequest {
  const createdAt = new Date().toISOString();
  const request = deps.store.createRequest({
    sessionId: "",
    messageId: "",
    guestName,
    itemId: HOUSE_ACCESS_ID,
    itemTitle: HOUSE_ACCESS_TITLE,
    guestMessage: HOUSE_ACCESS_TITLE,
    createdAt,
    kind: "house-access",
    claimHash,
  });
  deps.store.record("approval_requested", `${request.guestName} asked for ${HOUSE_ACCESS_TITLE}`, {
    event: "access_request.created",
    itemTitle: HOUSE_ACCESS_TITLE,
    guestName: request.guestName,
    requestId: request.id,
    matchCode: request.matchCode,
    createdAt: request.createdAt,
  });
  logEvent("approval_requested", { item: HOUSE_ACCESS_TITLE, requestId: request.id });
  emitWebhook(deps, {
    event: "access_request.created",
    requestId: request.id,
    id: request.id,
    guestName: request.guestName,
    itemTitle: HOUSE_ACCESS_TITLE,
    itemId: HOUSE_ACCESS_ID,
    message: HOUSE_ACCESS_TITLE,
    matchCode: request.matchCode,
    createdAt: request.createdAt,
    hostConsoleUrl: `${deps.publicBase}/host`,
  });
  return request;
}

export interface DecisionOutcome {
  ok: true;
  id: string;
  status: "approved" | "denied";
  guestName: string;
  itemTitle: string;
  expiresAt: string | null;
}

export async function decideRequest(
  deps: ElfDeps,
  requestId: string,
  action: "approve" | "deny",
  decidedBy: DecidedBy,
): Promise<DecisionOutcome | { ok: false; status: number; error: string }> {
  const request = deps.store.getRequest(requestId);
  if (!request) return { ok: false, status: 404, error: "That request is no longer in the queue." };
  if (request.status !== "waiting") {
    return { ok: false, status: 409, error: "The host already decided this one." };
  }
  if (request.kind === "house-access" || request.itemId === HOUSE_ACCESS_ID) {
    return decideHouseAccess(deps, request, action, decidedBy);
  }
  const session = deps.store.getSession(request.sessionId);
  if (!session) return { ok: false, status: 404, error: "That guest session is gone." };
  const message = deps.store.findMessage(session, request.messageId);

  if (action === "deny") {
    request.status = "denied";
    const shown = displayNameFor(request.itemTitle);
    const text = deniedCopy(shown, session.guestName);
    if (message) {
      message.kind = "denied";
      message.text = text;
      message.pending = {
        requestId: request.id,
        itemTitle: shown,
        status: "denied",
      };
      delete message.share;
      deps.store.touchSession(session.id);
    } else {
      deps.store.addMessage(session, elfMessage(text, "denied", {
        pending: { requestId: request.id, itemTitle: shown, status: "denied" },
      }));
    }
    const decidedAt = new Date().toISOString();
    deps.store.record("denied", `Declined ${request.itemTitle}`, {
      event: "access.denied",
      itemTitle: request.itemTitle,
      guestName: request.guestName,
      requestId: request.id,
      decidedBy,
      matchCode: request.matchCode,
      createdAt: decidedAt,
    });
    logEvent("request_denied", { item: request.itemTitle, requestId: request.id });
    emitWebhook(deps, {
      event: "access.denied",
      requestId: request.id,
      guestName: request.guestName || "Guest",
      itemTitle: request.itemTitle,
      itemId: request.itemId,
      decidedBy,
      createdAt: decidedAt,
    });
    return {
      ok: true,
      id: request.id,
      status: "denied",
      guestName: request.guestName || "Guest",
      itemTitle: request.itemTitle,
      expiresAt: null,
    };
  }

  const items = await deps.vault.listItems();
  const item = items.find((entry) => entry.id === request.itemId);
  if (!item) return { ok: false, status: 404, error: "That item is no longer available." };
  if (session.mints >= MINT_LIMIT) {
    return { ok: false, status: 429, error: "This guest has hit the share limit." };
  }
  if (!deps.allowMint()) {
    return { ok: false, status: 429, error: "Too many share links from this network. Nothing was revealed." };
  }
  const card = await mintCard(deps, item, "OneHour");
  if (!card) return { ok: false, status: 502, error: "I couldn't create that share link. Nothing was revealed." };
  request.status = "approved";
  session.mints += 1;
  card.itemTitle = displayNameFor(item.title);
  const text = approvedCopy(displayNameFor(item.title), session.guestName);
  if (message) {
    message.kind = "share";
    message.text = text;
    message.share = card;
    message.pending = {
      requestId: request.id,
      itemTitle: displayNameFor(item.title),
      status: "approved",
    };
    deps.store.touchSession(session.id);
  } else {
    deps.store.addMessage(session, elfMessage(text, "share", {
      share: card,
      pending: { requestId: request.id, itemTitle: displayNameFor(item.title), status: "approved" },
    }));
  }
  const decidedAt = new Date().toISOString();
  deps.store.record("approved", `Approved a 1-hour view-once link for ${item.title}`, {
    event: "access.approved",
    itemTitle: item.title,
    guestName: request.guestName,
    requestId: request.id,
    decidedBy,
    matchCode: request.matchCode,
    createdAt: decidedAt,
  });
  deps.store.record("share_minted", `Minted a 1-hour view-once link for ${item.title}`, {
    event: "share.minted",
    itemTitle: item.title,
    guestName: request.guestName,
    requestId: request.id,
    matchCode: request.matchCode,
    createdAt: decidedAt,
  });
  logEvent("request_approved", { item: item.title, requestId: request.id, window: "OneHour" });
  emitWebhook(deps, {
    event: "access.approved",
    requestId: request.id,
    guestName: request.guestName || "Guest",
    itemTitle: item.title,
    itemId: item.id,
    decidedBy,
    expiresAt: card.expiresAt,
    createdAt: decidedAt,
  });
  return {
    ok: true,
    id: request.id,
    status: "approved",
    guestName: request.guestName || "Guest",
    itemTitle: item.title,
    expiresAt: card.expiresAt,
  };
}
