export type ShareWindow = "OneHour" | "OneDay";

export type Tier = "auto-share" | "host-approval";

export interface CatalogItem {
  id: string;
  title: string;
  displayName: string;
  tier: Tier;
}

export interface PublicItem {
  id: string;
  vaultId: string;
  title: string;
  tags: string[];
  tier: Tier;
  category: string;
  aliases: string[];
  publicNotes?: string;
}

export interface ShareCard {
  url: string;
  itemTitle: string;
  expiresAt: string;
  oneTimeOnly: true;
  demo: boolean;
  window: ShareWindow;
}

export interface PendingCard {
  requestId: string;
  itemTitle: string;
  status: "waiting" | "approved" | "denied";
  matchCode?: string;
}

export type MessageKind =
  | "guest"
  | "share"
  | "pending"
  | "blocked"
  | "denied"
  | "chat"
  | "error";

export interface ChatMessage {
  id: string;
  role: "guest" | "elf";
  text: string;
  at: string;
  kind: MessageKind;
  share?: ShareCard;
  pending?: PendingCard;
  notes?: { title: string; body: string };
  picks?: CatalogItem[];
}

export interface Session {
  id: string;
  guestName: string;
  messages: ChatMessage[];
  mints: number;
  createdAt: string;
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  messageId: string;
  guestName: string;
  itemId: string;
  itemTitle: string;
  guestMessage: string;
  createdAt: string;
  status: "waiting" | "approved" | "denied";
  matchCode: string;
  kind?: "house-access";
  claimHash?: string;
  claimed?: boolean;
}

export interface RequestSummary {
  id: string;
  guestName: string;
  itemTitle: string;
  itemId: string;
  status: ApprovalRequest["status"];
  createdAt: string;
  message: string;
  matchCode: string;
}

export type AuditKind =
  | "share_minted"
  | "approval_requested"
  | "approved"
  | "denied"
  | "blocked";

export type DecidedBy = "host-console" | "grok-bot";

export type AuditLogEvent =
  | "access_request.created"
  | "access.auto_shared"
  | "access.approved"
  | "access.denied"
  | "access.blocked"
  | "share.minted";

export interface AuditEvent {
  id: string;
  at: string;
  kind: AuditKind;
  event: AuditLogEvent;
  summary: string;
  itemTitle?: string;
  guestName?: string;
  requestId?: string;
  reason?: string;
  decidedBy?: DecidedBy;
  matchCode?: string;
}

export interface AuditLogEntry {
  id: string;
  event: AuditLogEvent;
  guestName?: string;
  itemTitle?: string;
  requestId?: string;
  reason?: string;
  decidedBy?: DecidedBy;
  matchCode?: string;
  createdAt: string;
}

export interface QueueItem {
  id: string;
  guestName: string;
  itemTitle: string;
  createdAt: string;
  matchCode: string;
}

export interface ServiceStatus {
  state: string;
  detail: string;
}

export interface Services {
  onepassword: ServiceStatus;
  grok: ServiceStatus;
  webhook: ServiceStatus;
}

export interface GuestSnapshot {
  sessionId: string;
  guestName: string;
  messages: ChatMessage[];
}

export interface HostMetrics {
  pending: number;
  minted: number;
  blocked: number;
  vault: string;
}

export interface HostSnapshot {
  queue: QueueItem[];
  audit: AuditEvent[];
  services: Services;
  metrics: HostMetrics;
}

export interface MintedShare {
  url: string;
  demo: boolean;
  expiresAt: string;
  oneTimeOnly: true;
  window: ShareWindow;
  itemTitle: string;
}

export interface DemoShareView {
  state: "ready" | "spent" | "expired" | "missing";
  title: string;
  expiresAt?: string;
  window?: ShareWindow;
  notes?: string;
}

export interface VaultProvider {
  mode: "demo" | "live";
  vaultName: string;
  available: boolean;
  listItems(): Promise<PublicItem[]>;
  mintShare(item: PublicItem, window: ShareWindow): Promise<MintedShare>;
}
