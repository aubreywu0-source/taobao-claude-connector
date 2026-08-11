import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "../config.js";
import { createMcpServer } from "../mcp/create-server.js";
import type { CatalogService } from "../services/catalog-service.js";

function requireBearerToken(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!config.CONNECTOR_BEARER_TOKEN) return next();
    const expected = `Bearer ${config.CONNECTOR_BEARER_TOKEN}`;
    if (req.header("authorization") !== expected) {
      res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "unauthorized" });
      return;
    }
    next();
  };
}

export function createApp(config: AppConfig, catalog: CatalogService) {
  const app = createMcpExpressApp({ host: "0.0.0.0" });

  app.disable("x-powered-by");
  app.get("/health", (_req, res) => {
    res.json({ ok: true, service: "taobao-claude-connector", version: "0.2.0" });
  });

  const auth = requireBearerToken(config);

  app.post(config.MCP_PATH, auth, async (req, res) => {
    const server = createMcpServer(config, catalog);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("MCP request failed", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    } finally {
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
    }
  });

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed" },
      id: null,
    });
  };
  app.get(config.MCP_PATH, auth, methodNotAllowed);
  app.delete(config.MCP_PATH, auth, methodNotAllowed);

  return app;
}
