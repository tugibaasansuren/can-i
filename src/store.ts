import { randomInt, randomUUID } from "node:crypto";

import type {
  ApprovalRequest,
  AuditEvent,
  AuditKind,
  AuditLogEntry,
  AuditLogEvent,
  ChatMessage,
  DecidedBy,
  HostMetrics,
  QueueItem,
  RequestSummary,
  Session,
} from "./types.ts";

export type Topic =
  | { kind: "session"; sessionId: string }
  | { kind: "host" };

type Listener = (topic: Topic) => void;

const MAX_AUDIT = 200;
const MAX_MESSAGES = 40;

export class Store {
  private readonly sessions = new Map<string, Session>();
  private readonly requests = new Map<string, ApprovalRequest>();
  private readonly auditLog: AuditEvent[] = [];
  private readonly listeners = new Set<Listener>();
  private mintedCount = 0;
  private blockedCount = 0;

  createSession(guestName: string, now: string): Session {
    const session: Session = {
      id: randomUUID(),
      guestName,
      messages: [],
      mints: 0,
      createdAt: now,
    };
    this.sessions.set(session.id, session);
    return session;
  }

  getSession(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  rename(session: Session, guestName: string): void {
    if (guestName) session.guestName = guestName;
  }

  addMessage(session: Session, message: ChatMessage): void {
    session.messages.push(message);
    if (session.messages.length > MAX_MESSAGES) {
      session.messages.splice(0, session.messages.length - MAX_MESSAGES);
    }
    this.emit({ kind: "session", sessionId: session.id });
  }

  findMessage(session: Session, messageId: string): ChatMessage | undefined {
    return session.messages.find((message) => message.id === messageId);
  }

  createRequest(input: Omit<ApprovalRequest, "id" | "status" | "matchCode">): ApprovalRequest {
    const request: ApprovalRequest = {
      ...input,
      id: randomUUID(),
      status: "waiting",
      matchCode: randomInt(0, 10000).toString().padStart(4, "0"),
    };
    this.requests.set(request.id, request);
    this.emit({ kind: "host" });
    return request;
  }

  getRequest(id: string): ApprovalRequest | undefined {
    return this.requests.get(id);
  }

  waitingFor(sessionId: string, itemId: string): ApprovalRequest | undefined {
    for (const request of this.requests.values()) {
      if (
        request.sessionId === sessionId &&
        request.itemId === itemId &&
        request.status === "waiting"
      ) {
        return request;
      }
    }
    return undefined;
  }

  listRequests(): RequestSummary[] {
    return [...this.requests.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((request) => ({
        id: request.id,
        guestName: request.guestName || "Guest",
        itemTitle: request.itemTitle,
        itemId: request.itemId,
        status: request.status,
        createdAt: request.createdAt,
        message: request.guestMessage,
        matchCode: request.matchCode,
      }));
  }

  queue(): QueueItem[] {
    return [...this.requests.values()]
      .filter((request) => request.status === "waiting")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((request) => ({
        id: request.id,
        guestName: request.guestName || "Guest",
        itemTitle: request.itemTitle,
        createdAt: request.createdAt,
        matchCode: request.matchCode,
      }));
  }

  audit(): AuditEvent[] {
    return [...this.auditLog].reverse();
  }

  auditLogs(): AuditLogEntry[] {
    return [...this.auditLog].reverse().slice(0, MAX_AUDIT).map((entry) => {
      const log: AuditLogEntry = {
        id: entry.id,
        event: entry.event,
        createdAt: entry.at,
      };
      if (entry.guestName) log.guestName = entry.guestName;
      if (entry.itemTitle) log.itemTitle = entry.itemTitle;
      if (entry.requestId) log.requestId = entry.requestId;
      if (entry.reason) log.reason = entry.reason;
      if (entry.decidedBy) log.decidedBy = entry.decidedBy;
      if (entry.matchCode) log.matchCode = entry.matchCode;
      return log;
    });
  }

  metrics(vault: string): HostMetrics {
    return {
      pending: this.queue().length,
      minted: this.mintedCount,
      blocked: this.blockedCount,
      vault,
    };
  }

  touchSession(sessionId: string): void {
    this.emit({ kind: "session", sessionId });
  }

  record(
    kind: AuditKind,
    summary: string,
    extra: {
      event: AuditLogEvent;
      itemTitle?: string;
      guestName?: string;
      requestId?: string;
      reason?: string;
      decidedBy?: DecidedBy;
      matchCode?: string;
      createdAt?: string;
    },
  ): void {
    if (kind === "share_minted") this.mintedCount += 1;
    if (kind === "blocked") this.blockedCount += 1;
    this.auditLog.push({
      id: randomUUID(),
      at: extra.createdAt ?? new Date().toISOString(),
      kind,
      event: extra.event,
      summary,
      itemTitle: extra.itemTitle,
      guestName: extra.guestName,
      requestId: extra.requestId,
      reason: extra.reason,
      decidedBy: extra.decidedBy,
      matchCode: extra.matchCode,
    });
    if (this.auditLog.length > MAX_AUDIT) this.auditLog.shift();
    this.emit({ kind: "host" });
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(topic: Topic): void {
    for (const listener of this.listeners) listener(topic);
  }
}
