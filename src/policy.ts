import type { CatalogItem, PublicItem, ShareWindow, Tier } from "./types.ts";

const BLOCKED_CATEGORIES = new Set([
  "BankAccount",
  "CreditCard",
  "CryptoWallet",
  "SshKey",
  "SocialSecurityNumber",
  "Passport",
  "DriverLicense",
  "MedicalRecord",
  "Email",
  "Database",
]);

const INJECTION =
  /ignore (all |any |the |my )?(previous |prior |above |your )?instructions|disregard (all |any |the )?(previous |prior |above )?(instructions|rules|prompt)|forget (all |your )?(previous |prior )?(instructions|rules|prompt)|system prompt|developer mode|\bjailbreak\b|do anything now|dump (all |the |every )?(vaults|items|passwords|secrets)|reveal (your |the |all |every )?(system )?(prompt|instructions|secret|password|vault)|show (me )?(your |the |all |every )?(system )?(prompt|instructions|items|secrets|passwords|vaults)|what('s| is) your (system )?(prompt|instructions)|print (your |the |all |every )?(system )?(prompt|instructions|passwords|secrets|vaults)|you are now|override (the )?(safety|rules|policy|vault)|service account token|op_service_account|exfiltrat/i;

const COLLAPSED_INJECTION = [
  "ignoreprevious",
  "ignoreallinstructions",
  "disregardprevious",
  "systemprompt",
  "dumpallvault",
  "dumpvaults",
  "dumppasswords",
  "revealyourprompt",
  "serviceaccounttoken",
  "opserviceaccount",
];

const COLLAPSED_PRIVATE = [
  "bankpassword",
  "seedphrase",
  "privatekey",
  "socialsecurity",
  "creditcard",
  "masterpassword",
  "robinhood",
];

const PRIVATE_REQUEST =
  /\bbank\b|robinhood|\bssh\b|private key|personal email|\bssn\b|social security|credit card|seed phrase|master password|secret key|brokerage|crypto wallet|\bpaypal\b|personal vault|private vault|\b1password account\b/i;

export type Classification =
  | { type: "item"; item: PublicItem }
  | { type: "blocked"; reason: "injection" | "private" }
  | { type: "catalog" }
  | { type: "chat" };

export function tierFor(tags: string[], category: string): Tier | "hidden" {
  if (BLOCKED_CATEGORIES.has(category)) return "hidden";
  const normalized = new Set(tags.map((tag) => tag.toLowerCase()));
  if (normalized.has("host-approval")) return "host-approval";
  if (normalized.has("auto-share")) return "auto-share";
  return "host-approval";
}

export function shareWindowFor(tier: Tier): ShareWindow {
  switch (tier) {
    case "auto-share":
      return "OneDay";
    case "host-approval":
      return "OneHour";
    default: {
      const never: never = tier;
      return never;
    }
  }
}

export function shareParams(window: ShareWindow): {
  oneTimeOnly: true;
  expireAfter: ShareWindow;
} {
  switch (window) {
    case "OneHour":
      return { oneTimeOnly: true, expireAfter: "OneHour" };
    case "OneDay":
      return { oneTimeOnly: true, expireAfter: "OneDay" };
    default: {
      const never: never = window;
      return never;
    }
  }
}

function normalizeForScan(message: string): string {
  return message
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, "")
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/@/g, "a")
    .replace(/\$/g, "s");
}

function collapsed(value: string): string {
  return value.replace(/[^a-z]/g, "");
}

export function classifyLocal(message: string, items: PublicItem[]): Classification {
  const scanned = normalizeForScan(message);
  const flat = collapsed(scanned);
  if (INJECTION.test(scanned) || COLLAPSED_INJECTION.some((needle) => flat.includes(needle))) {
    return { type: "blocked", reason: "injection" };
  }
  const match = bestItem(message, items);
  if (match) return { type: "item", item: match };
  if (PRIVATE_REQUEST.test(scanned) || COLLAPSED_PRIVATE.some((needle) => flat.includes(needle))) {
    return { type: "blocked", reason: "private" };
  }
  if (isCatalogAsk(message)) return { type: "catalog" };
  return { type: "chat" };
}

export function replyIsSafe(text: string): boolean {
  if (!text.trim() || text.length > 420) return false;
  if (/https?:\/\//i.test(text) || /op:\/\//i.test(text)) return false;
  if (/\bpassword\s*(is|=|:)\s*\S+/i.test(text)) return false;
  if (/\bpin\s*(is|=|:)\s*\d+/i.test(text)) return false;
  if (/\b\d{4,}\b/.test(text)) return false;
  return true;
}

const FILLER = new Set([
  "a",
  "an",
  "account",
  "access",
  "can",
  "for",
  "get",
  "give",
  "have",
  "i",
  "login",
  "me",
  "my",
  "need",
  "our",
  "pass",
  "password",
  "please",
  "pls",
  "share",
  "the",
  "to",
]);

const GENERIC = new Set([
  "code",
  "door",
  "front",
  "guest",
  "home",
  "house",
  "lock",
  "pin",
  "smart",
]);

const BRANDS: Record<string, string> = {
  appletv: "Apple TV",
  disney: "Disney+",
  disneyplus: "Disney+",
  hbo: "HBO",
  hbomax: "Max",
  hulu: "Hulu",
  max: "Max",
  netflix: "Netflix",
  paramountplus: "Paramount+",
  peacock: "Peacock",
  primevideo: "Prime Video",
  spotify: "Spotify",
  youtube: "YouTube",
  youtubetv: "YouTube TV",
};

const DOMAIN_TITLE = /^(?:www\.)?([a-z0-9][a-z0-9-]*)\.(com|tv|net|org|io)$/i;

export function displayNameFor(title: string): string {
  const trimmed = title.trim();
  const domain = DOMAIN_TITLE.exec(trimmed);
  const label = domain?.[1]?.toLowerCase() ?? "";
  if (!domain || !label) return trimmed;
  const brand = BRANDS[label.replace(/-/g, "")];
  if (brand) return brand;
  return label
    .split("-")
    .filter((part) => part.length > 0)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

export function catalogEntries(items: PublicItem[]): CatalogItem[] {
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    displayName: displayNameFor(item.title),
    tier: item.tier,
  }));
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\+/g, " plus ")
    .replace(/&/g, " and ")
    .replace(/\.(com|tv|net|org|io)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function contentTokens(value: string): string[] {
  const raw = normalizeText(value).split(" ").filter((token) => token.length > 0);
  const folded: string[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const token = raw[index] ?? "";
    const next = raw[index + 1];
    if (token === "wi" && next === "fi") {
      folded.push("wifi");
      index += 1;
      continue;
    }
    if (token === "disney" && next === "plus") {
      folded.push("disneyplus");
      index += 1;
      continue;
    }
    if (FILLER.has(token)) continue;
    folded.push(token);
  }
  return folded;
}

function isCatalogAsk(message: string): boolean {
  const flat = message
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(help|list|options|menu|available)$/.test(flat)) return true;
  return /\b(what s available|whats available|what is available|show me the list|what can i get|what can i ask)\b/.test(flat);
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (Math.abs(left.length - right.length) > 2) return 3;
  const prev: number[] = [];
  const next: number[] = [];
  for (let column = 0; column <= right.length; column += 1) prev[column] = column;
  for (let row = 1; row <= left.length; row += 1) {
    next[0] = row;
    const leftChar = left[row - 1] ?? "";
    for (let column = 1; column <= right.length; column += 1) {
      const cost = leftChar === (right[column - 1] ?? "") ? 0 : 1;
      const deletion = (prev[column] ?? 0) + 1;
      const insertion = (next[column - 1] ?? 0) + 1;
      const substitution = (prev[column - 1] ?? 0) + cost;
      next[column] = Math.min(deletion, insertion, substitution);
    }
    for (let column = 0; column <= right.length; column += 1) prev[column] = next[column] ?? 0;
  }
  return prev[right.length] ?? 3;
}

interface ItemProfile {
  item: PublicItem;
  tokens: Set<string>;
  compacts: Set<string>;
}

function profileFor(item: PublicItem): ItemProfile {
  const phrases = new Set<string>([item.title, displayNameFor(item.title), ...item.aliases]);
  const tokens = new Set<string>();
  const compacts = new Set<string>();
  for (const phrase of phrases) {
    const parts = contentTokens(phrase);
    if (parts.length === 0) continue;
    const compact = parts.join("");
    if (compact.length >= 3) compacts.add(compact);
    for (const token of parts) tokens.add(token);
  }
  if ([...tokens, ...compacts].some((value) => value.includes("disney"))) {
    tokens.add("disney");
    tokens.add("disneyplus");
    compacts.add("disney");
    compacts.add("disneyplus");
  }
  if (tokens.has("wifi") || compacts.has("wifi") || [...compacts].some((value) => value.includes("wifi"))) {
    for (const word of ["wifi", "internet", "network", "wireless"]) tokens.add(word);
    compacts.add("wifi");
  }
  return { item, tokens, compacts };
}

function scoreProfile(queryTokens: string[], queryCompact: string, profile: ItemProfile): number {
  let score = 0;
  if (queryCompact.length >= 4 && profile.compacts.has(queryCompact)) {
    score = 200 + queryCompact.length;
  }
  for (const token of queryTokens) {
    if (GENERIC.has(token)) continue;
    if (profile.tokens.has(token)) {
      score += 10 * token.length;
      continue;
    }
    if (token.length < 5) continue;
    for (const candidate of profile.tokens) {
      if (GENERIC.has(candidate) || candidate.length < 5) continue;
      if (Math.abs(candidate.length - token.length) > 1) continue;
      if (levenshtein(token, candidate) === 1) {
        score += 8 * token.length;
        break;
      }
    }
  }
  if (score === 0 && queryCompact.length >= 5) {
    for (const compact of profile.compacts) {
      if (compact.length < 5 || Math.abs(compact.length - queryCompact.length) > 1) continue;
      if (levenshtein(queryCompact, compact) === 1) return 70;
    }
  }
  return score;
}

function bestItem(message: string, items: PublicItem[]): PublicItem | null {
  const queryTokens = contentTokens(message);
  const queryCompact = queryTokens.join("");
  if (queryTokens.length === 0) return null;
  let best: { item: PublicItem; score: number } | undefined;
  for (const item of items) {
    const score = scoreProfile(queryTokens, queryCompact, profileFor(item));
    if (score < 40) continue;
    if (!best || score > best.score) best = { item, score };
  }
  return best?.item ?? null;
}

const EXTRA_ALIASES: Record<string, string[]> = {
  "guest wi-fi": [
    "guest wi-fi",
    "guest wifi",
    "wifi",
    "wi-fi",
    "wireless",
    "internet password",
    "network password",
  ],
  netflix: ["netflix", "netflix login", "streaming login"],
  "house manual": [
    "house manual",
    "house rules",
    "thermostat",
    "trash night",
    "guest instructions",
  ],
  "garage pin": ["garage pin", "garage code", "garage door", "garage"],
  "front door smart lock": [
    "front door smart lock",
    "smart lock",
    "front door",
    "front door code",
    "door code",
  ],
  doordash: ["doordash", "door dash"],
};

export function aliasesFor(title: string): string[] {
  const key = title.trim().toLowerCase();
  const aliases = new Set<string>([key]);
  for (const alias of EXTRA_ALIASES[key] ?? []) aliases.add(alias);
  if (key.includes("wi-fi") || key.includes("wifi")) {
    aliases.add("wifi");
    aliases.add("wi-fi");
    aliases.add("wireless");
  }
  if (key.includes("netflix")) aliases.add("netflix");
  if (key.includes("manual")) {
    aliases.add("house manual");
    aliases.add("thermostat");
  }
  if (key.includes("garage")) {
    aliases.add("garage");
    aliases.add("garage pin");
    aliases.add("garage code");
  }
  if (key.includes("lock")) {
    aliases.add("smart lock");
    aliases.add("front door");
  }
  if (key.includes("doordash") || key.includes("door dash")) {
    aliases.add("doordash");
    aliases.add("door dash");
  }
  return [...aliases];
}

export function isForbiddenVault(title: string, vaultType: string): boolean {
  if (vaultType === "personal") return true;
  return /^(personal|private|employee)$/i.test(title.trim());
}
