import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/create-app.js";
import { MockTaobaoProvider } from "../src/providers/mock-taobao-provider.js";
import { CatalogService } from "../src/services/catalog-service.js";

describe("Remote MCP HTTP endpoint", () => {
  let httpServer: Server;
  let client: Client;

  beforeAll(async () => {
    const config = loadConfig({
      PORT: "3000",
      MCP_PATH: "/mcp",
      TAOBAO_PROVIDER: "mock",
    });
    const app = createApp(
      config,
      new CatalogService(new MockTaobaoProvider()),
    );
    httpServer = await new Promise<Server>((resolve) => {
      const server = app.listen(0, "127.0.0.1", () => resolve(server));
    });
    const address = httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("Could not determine test server port");
    }

    client = new Client({ name: "integration-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${address.port}/mcp`),
    );
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    await new Promise<void>((resolve, reject) => {
      httpServer.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it("publishes the expected Claude tools", async () => {
    const result = await client.listTools();
    expect(result.tools.map((tool) => tool.name)).toEqual([
      "taobao_connector_status",
      "start_taobao_login",
      "check_taobao_login",
      "search_taobao_products",
      "get_taobao_product",
      "compare_taobao_products",
      "add_to_taobao_cart",
      "close_taobao_session",
    ]);
  });

  it("returns structured search data through MCP", async () => {
    const result = await client.callTool({
      name: "search_taobao_products",
      arguments: { query: "白裙", max_price: 200, limit: 5 },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      provider: "mock",
      mockData: true,
      total: 2,
    });
  });

  it("adds a searched product to the mock cart through MCP", async () => {
    const result = await client.callTool({
      name: "add_to_taobao_cart",
      arguments: {
        product_id: "mock-dress-001",
        preferred_options: ["奶油白", "M"],
        quantity: 1,
      },
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      provider: "mock",
      added: true,
      productId: "mock-dress-001",
    });
  });
});
