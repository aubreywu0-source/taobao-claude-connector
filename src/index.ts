import { loadConfig } from "./config.js";
import { createApp } from "./http/create-app.js";
import { createProvider } from "./providers/create-provider.js";
import { CatalogService } from "./services/catalog-service.js";

const config = loadConfig();
const provider = createProvider(config);
const catalog = new CatalogService(provider);
const app = createApp(config, catalog);

const httpServer = app.listen(config.PORT, "0.0.0.0", () => {
  console.log(`Taobao Claude Connector listening on port ${config.PORT}`);
  console.log(`MCP endpoint: ${config.MCP_PATH}`);
  console.log(`Provider: ${provider.name}`);
});

function shutdown(signal: string) {
  console.log(`Received ${signal}; shutting down.`);
  httpServer.close((error) => {
    if (error) {
      console.error("Shutdown failed", error);
      process.exit(1);
    }
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
