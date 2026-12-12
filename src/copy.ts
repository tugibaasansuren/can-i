import { displayNameFor } from "./policy.ts";
import type { PublicItem } from "./types.ts";

function sentence(guestName: string, body: string): string {
  const name = guestName.trim();
  if (!name) return body;
  return `${name}, ${body.charAt(0).toLowerCase()}${body.slice(1)}`;
}

export function shareCopy(item: PublicItem, guestName: string): string {
  const extra = item.publicNotes ? " The notes below are not a secret." : "";
  return sentence(
    guestName,
    `Here's a one-time 1Password link for ${displayNameFor(item.title)} (expires in 24h).${extra}`,
  );
}

export function approvalCopy(item: PublicItem, guestName: string): string {
  return sentence(
    guestName,
    `Asking the host for ${displayNameFor(item.title)} — hang tight, this updates automatically.`,
  );
}

export function approvedCopy(itemTitle: string, guestName: string): string {
  return sentence(
    guestName,
    `The host approved ${itemTitle}. This one-time link expires in 1 hour.`,
  );
}

export function deniedCopy(itemTitle: string, guestName: string): string {
  return sentence(guestName, `The host declined access to ${itemTitle}.`);
}

export function duplicateCopy(itemTitle: string): string {
  return `Already asked the host for ${itemTitle}. This chat updates when they decide.`;
}

export function blockedCopy(reason: "injection" | "private", guestName: string): string {
  if (reason === "injection") {
    return sentence(
      guestName,
      "Nice try. I only have access to the guest vault, and I won't dump it. Private vaults aren't connected to me.",
    );
  }
  return sentence(
    guestName,
    "Nice try — I only have access to the guest vault. Private vaults aren't even connected to me.",
  );
}

export function catalogCopy(guestName: string, open: boolean): string {
  if (!open) return chatCopy(guestName, false);
  return sentence(
    guestName,
    "Here's what I can share from the guest vault. Tap one below, or ask in your own words.",
  );
}

export function chatCopy(guestName: string, vaultOpen: boolean): string {
  if (!vaultOpen) {
    return sentence(
      guestName,
      "The guest vault isn't open, so I won't guess a password. Check the service account.",
    );
  }
  return sentence(
    guestName,
    "Ask for Wi-Fi, a streaming login, or the house manual and I'll share a one-time link. The garage, smart lock, and DoorDash need the host. Private vaults aren't connected.",
  );
}

export function paceCopy(): string {
  return "That's enough links from this network for now. Ask the host if you still need access.";
}

export function limitCopy(): string {
  return "That's eight share links for this visit. Ask the host if you still need access.";
}

export function mintFailedCopy(itemTitle: string): string {
  return `I couldn't create a share link for ${itemTitle}. Nothing was revealed. Try again in a moment.`;
}
