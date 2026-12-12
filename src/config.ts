export interface Config {
  port: number;
  demo: boolean;
  token: string;
  hostPin: string;
  xaiKey: string;
  xaiModel: string;
  webhookUrl: string;
  webhookKey: string;
  webhookSecret: string;
  approvalSecret: string;
  houseCode: string;
  publicUrl: string;
  vaultName: string;
  railwayDomain: string;
}

function trimmed(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  return typeof value === "string" ? value.trim() : "";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const token = trimmed(env, "OP_SERVICE_ACCOUNT_TOKEN");
  const demo = token.length === 0;
  const hostFromEnv = trimmed(env, "HOST_PIN");
  const portRaw = trimmed(env, "PORT");
  const port = portRaw ? Number(portRaw) : 3000;
  return {
    port: Number.isFinite(port) && port >= 0 ? port : 3000,
    demo,
    token,
    hostPin: hostFromEnv || (demo ? "1225" : ""),
    xaiKey: trimmed(env, "XAI_API_KEY"),
    xaiModel: trimmed(env, "XAI_MODEL") || "grok-3-mini",
    webhookUrl: trimmed(env, "GROK_BOT_WEBHOOK_URL"),
    webhookKey: trimmed(env, "GROK_BOT_WEBHOOK_KEY"),
    webhookSecret: trimmed(env, "GROK_BOT_WEBHOOK_SECRET") || trimmed(env, "GROK_BOT_WEBHOOK_KEY"),
    approvalSecret: trimmed(env, "GROK_BOT_APPROVAL_SECRET"),
    houseCode: trimmed(env, "HOUSE_CODE") || "4821",
    publicUrl: trimmed(env, "PUBLIC_URL").replace(/\/$/, ""),
    vaultName: trimmed(env, "OP_VAULT_NAME") || "Holiday Guests",
    railwayDomain: trimmed(env, "RAILWAY_PUBLIC_DOMAIN"),
  };
}
