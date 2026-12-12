import { createClient, ItemShareDuration, type Client, type ItemOverview } from "@1password/sdk";

import type { Config } from "./config.ts";
import { logEvent, redact } from "./log.ts";
import { aliasesFor, isForbiddenVault, shareParams, tierFor } from "./policy.ts";
import type { MintedShare, PublicItem, ShareWindow, VaultProvider } from "./types.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function expiresAt(window: ShareWindow): string {
  const span = window === "OneHour" ? HOUR : DAY;
  return new Date(Date.now() + span).toISOString();
}

function toDuration(window: ShareWindow): ItemShareDuration {
  const params = shareParams(window);
  switch (params.expireAfter) {
    case "OneHour":
      return ItemShareDuration.OneHour;
    case "OneDay":
      return ItemShareDuration.OneDay;
    default: {
      const never: never = params.expireAfter;
      return never;
    }
  }
}

function toPublicItem(overview: ItemOverview, publicNotes?: string): PublicItem | null {
  const tier = tierFor(overview.tags, overview.category);
  if (tier === "hidden") return null;
  return {
    id: overview.id,
    vaultId: overview.vaultId,
    title: overview.title,
    tags: [...overview.tags],
    tier,
    category: overview.category,
    aliases: aliasesFor(overview.title),
    publicNotes,
  };
}

export class LiveVault implements VaultProvider {
  readonly mode = "live" as const;
  readonly available = true;
  readonly vaultName: string;
  private readonly client: Client;
  private readonly vaultId: string;
  private catalog: { at: number; items: PublicItem[] } | null = null;

  constructor(client: Client, vaultName: string, vaultId: string) {
    this.client = client;
    this.vaultName = vaultName;
    this.vaultId = vaultId;
  }

  async listItems(): Promise<PublicItem[]> {
    if (this.catalog && Date.now() - this.catalog.at < 30_000) {
      return this.catalog.items;
    }
    const overviews = await this.client.items.list(this.vaultId);
    const items: PublicItem[] = [];
    for (const overview of overviews) {
      if (overview.vaultId !== this.vaultId) continue;
      let publicNotes: string | undefined;
      const tier = tierFor(overview.tags, overview.category);
      if (tier === "auto-share" && overview.category === "SecureNote") {
        publicNotes = await this.readNotes(overview);
      }
      const item = toPublicItem(overview, publicNotes);
      if (item) items.push(item);
    }
    this.catalog = { at: Date.now(), items };
    return items;
  }

  async mintShare(item: PublicItem, window: ShareWindow): Promise<MintedShare> {
    if (item.vaultId !== this.vaultId) {
      throw new Error("Refusing to share an item outside the guest vault.");
    }
    const params = shareParams(window);
    // The full item is required by shares.create. It is not logged or returned.
    const full = await this.client.items.get(this.vaultId, item.id);
    const policy = await this.client.items.shares.getAccountPolicy(full.vaultId, full.id);
    const url = await this.client.items.shares.create(full, policy, {
      oneTimeOnly: params.oneTimeOnly,
      expireAfter: toDuration(window),
    });
    return {
      url,
      demo: false,
      expiresAt: expiresAt(window),
      oneTimeOnly: true,
      window,
      itemTitle: item.title,
    };
  }

  private async readNotes(overview: ItemOverview): Promise<string | undefined> {
    const full = await this.client.items.get(overview.vaultId, overview.id);
    const notes = full.notes.trim();
    return notes ? notes.slice(0, 600) : undefined;
  }
}

export async function createLiveVault(config: Config): Promise<LiveVault> {
  const client = await createClient({
    auth: config.token,
    integrationName: "Can I",
    integrationVersion: "1.0.0",
  });
  const vaults = await client.vaults.list();
  const vault = vaults.find((entry) => entry.title === config.vaultName);
  if (!vault) {
    throw new Error(`Vault "${config.vaultName}" is not visible to this service account.`);
  }
  if (isForbiddenVault(vault.title, vault.vaultType)) {
    throw new Error("Refusing a Personal, Private, or Employee vault.");
  }
  logEvent("vault_ready", {
    vault: vault.title,
    items: vault.activeItemCount,
    mode: "live",
  });
  return new LiveVault(client, vault.title, vault.id);
}

export function vaultErrorDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : "Vault unavailable";
  return redact(message);
}
