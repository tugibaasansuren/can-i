import { loadConfig } from "./config.ts";
import { logEvent } from "./log.ts";
import { createApp } from "./server.ts";

const config = loadConfig();
const { server, vault } = await createApp({ config });

server.listen(config.port, "0.0.0.0", () => {
  logEvent("listening", {
    port: config.port,
    demo: vault.mode === "demo",
    vault: vault.vaultName,
    grok: Boolean(config.xaiKey),
    webhook: Boolean(config.webhookUrl),
  });
});
