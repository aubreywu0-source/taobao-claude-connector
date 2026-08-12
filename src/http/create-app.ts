import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "../config.js";
import { createMcpServer } from "../mcp/create-server.js";
import type { CatalogService } from "../services/catalog-service.js";
import { takeoverPageHtml } from "./takeover-page.js";

const browserSessionIdPattern = /^[A-Za-z0-9_-]{32}$/u;

function validSessionId(value: string) {
  return browserSessionIdPattern.test(value);
}

function sessionIdFrom(req: Request) {
  return String((req.params as Record<string, string | undefined>).browserSessionId ?? "");
}

function sendTakeoverError(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : "人工验证页面暂时不可用";
  res.status(404).type("text/plain").send(message);
}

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
  app.set("trust proxy", 1);
  app.get("/health", (_req, res) => {
    // This version is intentionally explicit so deployment checks can confirm
    // Railway has switched traffic to the autonomous-cart release.
    res.json({ ok: true, service: "taobao-claude-connector", version: "0.4.0" });
  });

  const auth = requireBearerToken(config);

  const takeoverPath = `${config.MCP_PATH}/takeover/:browserSessionId`;
  app.get(takeoverPath, (req, res) => {
    const browserSessionId = sessionIdFrom(req);
    if (!validSessionId(browserSessionId)) {
      res.status(404).send("not found");
      return;
    }
    res
      .set({
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' blob:; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
      })
      .type("html")
      .send(takeoverPageHtml);
  });

  app.get(`${takeoverPath}/screenshot`, async (req, res) => {
    const browserSessionId = sessionIdFrom(req);
    if (!validSessionId(browserSessionId)) {
      res.status(404).send("not found");
      return;
    }
    try {
      const screenshot = await catalog.getTakeoverScreenshot(browserSessionId);
      res.set("Cache-Control", "no-store").type("png").send(screenshot);
    } catch (error) {
      sendTakeoverError(res, error);
    }
  });

  app.post(`${takeoverPath}/click`, async (req, res) => {
    const browserSessionId = sessionIdFrom(req);
    const x = Number(req.body?.x);
    const y = Number(req.body?.y);
    if (
      !validSessionId(browserSessionId) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > 1280 ||
      y < 0 ||
      y > 900
    ) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    try {
      await catalog.takeoverClick(browserSessionId, x, y);
      res.json({ ok: true });
    } catch (error) {
      sendTakeoverError(res, error);
    }
  });

  app.post(`${takeoverPath}/drag`, async (req, res) => {
    const browserSessionId = sessionIdFrom(req);
    const rawPoints = Array.isArray(req.body?.points) ? req.body.points : [];
    const points = rawPoints.map((point: unknown) => {
      const value = point as Record<string, unknown>;
      return {
        x: Number(value.x),
        y: Number(value.y),
        delayMs: Number(value.delayMs),
      };
    });
    const validPoints =
      points.length >= 2 &&
      points.length <= 120 &&
      points.every(
        (point: { x: number; y: number; delayMs: number }) =>
          Number.isFinite(point.x) &&
          Number.isFinite(point.y) &&
          Number.isFinite(point.delayMs) &&
          point.x >= 0 &&
          point.x <= 1280 &&
          point.y >= 0 &&
          point.y <= 900 &&
          point.delayMs >= 0 &&
          point.delayMs <= 500,
      );
    if (!validSessionId(browserSessionId) || !validPoints) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    try {
      await catalog.takeoverDrag(browserSessionId, points);
      res.json({ ok: true });
    } catch (error) {
      sendTakeoverError(res, error);
    }
  });

  app.post(`${takeoverPath}/type`, async (req, res) => {
    const browserSessionId = sessionIdFrom(req);
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    if (!validSessionId(browserSessionId) || text.length < 1 || text.length > 128) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    try {
      await catalog.takeoverType(browserSessionId, text);
      res.json({ ok: true });
    } catch (error) {
      sendTakeoverError(res, error);
    }
  });

  app.post(`${takeoverPath}/key`, async (req, res) => {
    const browserSessionId = sessionIdFrom(req);
    const key = typeof req.body?.key === "string" ? req.body.key : "";
    if (!validSessionId(browserSessionId) || !new Set(["Enter", "Tab", "Backspace", "Escape"]).has(key)) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    try {
      await catalog.takeoverPress(browserSessionId, key);
      res.json({ ok: true });
    } catch (error) {
      sendTakeoverError(res, error);
    }
  });

  app.post(config.MCP_PATH, auth, async (req, res) => {
    const host = req.get("host");
    const publicBaseUrl = config.PUBLIC_BASE_URL || (host ? `${req.protocol}://${host}` : undefined);
    const server = createMcpServer(config, catalog, publicBaseUrl?.replace(/\/$/u, ""));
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
