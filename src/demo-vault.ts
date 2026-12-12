import { randomBytes } from "node:crypto";

import { aliasesFor } from "./policy.ts";
import type {
  DemoShareView,
  MintedShare,
  PublicItem,
  ShareWindow,
  VaultProvider,
} from "./types.ts";

interface DemoShareRecord {
  token: string;
  title: string;
  expiresAt: string;
  window: ShareWindow;
  notes?: string;
  viewed: boolean;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function item(
  id: string,
  title: string,
  tier: PublicItem["tier"],
  category: string,
  publicNotes?: string,
): PublicItem {
  return {
    id,
    vaultId: "demo-holiday-guests",
    title,
    tags: [tier],
    tier,
    category,
    aliases: aliasesFor(title),
    publicNotes,
  };
}

export const DEMO_ITEMS: PublicItem[] = [
  item("demo-guest-wifi", "Guest Wi-Fi", "auto-share", "Login"),
  item("demo-netflix", "Netflix", "auto-share", "Login"),
  item(
    "demo-house-manual",
    "House Manual",
    "auto-share",
    "SecureNote",
    "Thermostat stays at 68°F. Trash and recycling go out Thursday night. Guest parking is the left side of the driveway. Coffee is in the left cabinet; mugs are above the dishwasher.",
  ),
  item("demo-garage", "Garage PIN", "host-approval", "Login"),
  item("demo-smart-lock", "Front Door Smart Lock", "host-approval", "Login"),
  item("demo-doordash", "DoorDash", "host-approval", "Login"),
];

function expiry(window: ShareWindow, now: number): string {
  switch (window) {
    case "OneHour":
      return new Date(now + HOUR).toISOString();
    case "OneDay":
      return new Date(now + DAY).toISOString();
    default: {
      const never: never = window;
      return never;
    }
  }
}

export class DemoVault implements VaultProvider {
  readonly mode = "demo" as const;
  readonly vaultName = "Holiday Guests";
  readonly available = true;
  private readonly shares = new Map<string, DemoShareRecord>();

  listItems(): Promise<PublicItem[]> {
    return Promise.resolve(DEMO_ITEMS.map((entry) => ({ ...entry })));
  }

  mintShare(itemToShare: PublicItem, window: ShareWindow): Promise<MintedShare> {
    const token = randomBytes(18).toString("base64url");
    const expiresAt = expiry(window, Date.now());
    this.shares.set(token, {
      token,
      title: itemToShare.title,
      expiresAt,
      window,
      notes: itemToShare.publicNotes,
      viewed: false,
    });
    return Promise.resolve({
      url: `/demo-share/${token}`,
      demo: true,
      expiresAt,
      oneTimeOnly: true,
      window,
      itemTitle: itemToShare.title,
    });
  }

  openShare(token: string, now = new Date()): DemoShareView {
    const record = this.shares.get(token);
    if (!record) return { state: "missing", title: "Unknown link" };
    if (record.viewed) return { state: "spent", title: record.title };
    if (new Date(record.expiresAt).getTime() <= now.getTime()) {
      return { state: "expired", title: record.title, expiresAt: record.expiresAt };
    }
    record.viewed = true;
    return {
      state: "ready",
      title: record.title,
      expiresAt: record.expiresAt,
      window: record.window,
      notes: record.notes,
    };
  }
}

export function createUnavailableVault(reason: string): VaultProvider {
  return {
    mode: "live",
    vaultName: "Holiday Guests",
    available: false,
    listItems(): Promise<PublicItem[]> {
      return Promise.resolve([]);
    },
    mintShare(): Promise<MintedShare> {
      return Promise.reject(new Error(reason));
    },
  };
}
