const BLOCKED_KEYS = new Set([
  "password",
  "pin",
  "secret",
  "token",
  "authorization",
  "notes",
  "message",
  "url",
  "share",
  "cookie",
  "hostpin",
  "housecode",
  "house_code",
  "guestcookie",
  "cani_guest",
  "claim",
  "claimhash",
  "claimtoken",
]);

export function logEvent(
  event: string,
  fields: Record<string, string | number | boolean | undefined> = {},
): void {
  const safe: Record<string, string | number | boolean> = { event };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (BLOCKED_KEYS.has(key.toLowerCase())) continue;
    safe[key] = value;
  }
  console.log(JSON.stringify(safe));
}

export function redact(value: string): string {
  return value.replace(/\b\d{3,}\b/g, "•••").replace(/\s+/g, " ").trim().slice(0, 180);
}
