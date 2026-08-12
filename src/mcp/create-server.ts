import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { CatalogService } from "../services/catalog-service.js";

function toolResult(data: unknown, summary: string) {
  return {
    content: [{ type: "text" as const, text: `${summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data as Record<string, unknown>,
  };
}

export function createMcpServer(
  config: AppConfig,
  catalog: CatalogService,
  publicBaseUrl?: string,
): McpServer {
  const server = new McpServer({
    name: "taobao-shopping-connector",
    version: "0.4.0",
    title: "淘宝购物助手",
  });

  server.registerTool(
    "taobao_connector_status",
    {
      title: "检查淘宝 Connector 状态",
      description:
        "检查当前淘宝购物 Connector 是否可用、是否使用模拟数据，以及登录功能是否已经启用。",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      toolResult(
        {
          ok: true,
          version: "0.4.0",
          provider: config.TAOBAO_PROVIDER,
          mockData: config.TAOBAO_PROVIDER === "mock",
          taobaoLogin: config.TAOBAO_PROVIDER === "playwright" ? "available" : "not_required",
          capabilities:
            config.TAOBAO_PROVIDER === "playwright"
              ? [
                  "qr_login",
                  "mtop_live_search",
                  "product_details",
                  "compare",
                  "add_to_cart",
                  "close_session",
                ]
              : ["search", "product_details", "compare", "mock_add_to_cart"],
        },
        "淘宝 Connector 正常运行。",
      ),
  );

  server.registerTool(
    "start_taobao_login",
    {
      title: "开始淘宝扫码登录",
      description:
        "启动一个隔离的真实淘宝浏览器会话，并返回淘宝登录页面截图。必须在实时搜索前调用；不要向用户索取淘宝密码。",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      try {
        const result = await catalog.startLogin();
        const takeoverUrl = publicBaseUrl
          ? `${publicBaseUrl}${config.MCP_PATH}/takeover/${encodeURIComponent(result.browserSessionId)}`
          : undefined;
        const content: Array<
          | { type: "text"; text: string }
          | { type: "image"; data: string; mimeType: string }
        > = [
          {
            type: "text",
            text: [
              `浏览器会话：${result.browserSessionId}`,
              `状态：${result.status}`,
              ...(takeoverUrl ? [`人工验证页面：${takeoverUrl}`] : []),
              ...result.instructions,
            ].join("\n"),
          },
        ];
        if (result.screenshotBase64) {
          content.push({
            type: "image",
            data: result.screenshotBase64,
            mimeType: "image/png",
          });
        }
        return {
          content,
          structuredContent: {
            browserSessionId: result.browserSessionId,
            status: result.status,
            expiresAt: result.expiresAt,
            instructions: result.instructions,
            takeoverUrl,
          },
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : "无法启动淘宝登录" }],
        };
      }
    },
  );

  server.registerTool(
    "check_taobao_login",
    {
      title: "检查淘宝登录状态",
      description: "扫码后检查指定浏览器会话是否已经成功登录淘宝。",
      inputSchema: {
        browser_session_id: z.string().min(20),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ browser_session_id }) => {
      try {
        const result = await catalog.checkLogin(browser_session_id);
        const takeoverUrl = publicBaseUrl
          ? `${publicBaseUrl}${config.MCP_PATH}/takeover/${encodeURIComponent(result.browserSessionId)}`
          : undefined;
        const content: Array<
          | { type: "text"; text: string }
          | { type: "image"; data: string; mimeType: string }
        > = [
          {
            type: "text",
            text: `${result.message}\n\n${JSON.stringify(
              {
                browserSessionId: result.browserSessionId,
                status: result.status,
                expiresAt: result.expiresAt,
                currentUrl: result.currentUrl,
                takeoverUrl,
              },
              null,
              2,
            )}`,
          },
        ];
        if (result.screenshotBase64) {
          content.push({
            type: "image",
            data: result.screenshotBase64,
            mimeType: "image/png",
          });
        }
        return {
          content,
          structuredContent: {
            browserSessionId: result.browserSessionId,
            status: result.status,
            expiresAt: result.expiresAt,
            currentUrl: result.currentUrl,
            message: result.message,
            takeoverUrl,
          },
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : "登录状态检查失败" }],
        };
      }
    },
  );

  server.registerTool(
    "search_taobao_products",
    {
      title: "搜索淘宝商品",
      description:
        "使用已登录浏览器会话中的淘宝实时搜索数据，根据关键词、预算、排除词和店铺类型找商品；不依赖搜索网页截图或动态 DOM。适合用户要求找商品、逛淘宝或给出购物推荐时调用。",
      inputSchema: {
        browser_session_id: z
          .string()
          .min(20)
          .optional()
          .describe("真实淘宝 Provider 的浏览器会话 ID；模拟 Provider 可省略"),
        query: z.string().min(1).max(120).describe("商品关键词，例如：白色 海边 连衣裙"),
        min_price: z.number().nonnegative().optional().describe("最低价格，人民币"),
        max_price: z.number().positive().optional().describe("最高价格，人民币"),
        negative_keywords: z.array(z.string().min(1)).max(20).optional().describe("不要出现的特征"),
        preferred_keywords: z.array(z.string().min(1)).max(20).optional().describe("偏好的特征"),
        shop_type: z.enum(["any", "tmall", "taobao"]).default("any"),
        sort: z.enum(["relevance", "price_asc", "price_desc", "rating_desc"]).default("relevance"),
        limit: z.number().int().min(1).max(20).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      if (
        input.min_price !== undefined &&
        input.max_price !== undefined &&
        input.min_price > input.max_price
      ) {
        return {
          isError: true,
          content: [{ type: "text", text: "最低价格不能高于最高价格。" }],
        };
      }
      try {
        const result = await catalog.search({
          query: input.query,
          browserSessionId: input.browser_session_id,
          minPrice: input.min_price,
          maxPrice: input.max_price,
          negativeKeywords: input.negative_keywords,
          preferredKeywords: input.preferred_keywords,
          shopType: input.shop_type,
          sort: input.sort,
          limit: input.limit,
        });
        const serializableResult = {
          ...result,
          screenshotBase64: undefined,
        };
        const content: Array<
          | { type: "text"; text: string }
          | { type: "image"; data: string; mimeType: string }
        > = [
          {
            type: "text",
            text: `找到 ${result.total} 个候选商品。\n\n${JSON.stringify(serializableResult, null, 2)}`,
          },
        ];
        if (result.screenshotBase64) {
          content.push({ type: "image", data: result.screenshotBase64, mimeType: "image/png" });
        }
        return {
          content,
          structuredContent: serializableResult,
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : "淘宝搜索失败" }],
        };
      }
    },
  );

  server.registerTool(
    "get_taobao_product",
    {
      title: "读取淘宝商品详情",
      description: "读取一个候选商品的价格、店铺、材质、颜色、评分和发货信息。",
      inputSchema: {
        browser_session_id: z.string().min(20).optional(),
        product_id: z.string().min(1).describe("搜索工具返回的商品 ID"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ product_id, browser_session_id }) => {
      const product = await catalog.getProduct(product_id, browser_session_id);
      if (!product) {
        return {
          isError: true,
          content: [{ type: "text", text: `找不到商品：${product_id}` }],
        };
      }
      return toolResult(product, `已读取商品“${product.title}”。`);
    },
  );

  server.registerTool(
    "compare_taobao_products",
    {
      title: "对比淘宝商品",
      description:
        "对比2至8个已搜索到的淘宝商品，返回最低价、最高评分和综合推荐。推荐只是辅助判断，不会购买商品。",
      inputSchema: {
        browser_session_id: z.string().min(20).optional(),
        product_ids: z.array(z.string().min(1)).min(2).max(8),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ product_ids, browser_session_id }) => {
      const comparison = await catalog.compare(product_ids, browser_session_id);
      if (!comparison) {
        return {
          isError: true,
          content: [{ type: "text", text: "至少需要两个有效商品才能进行对比。" }],
        };
      }
      return toolResult(comparison, `已对比 ${comparison.products.length} 个商品。`);
    },
  );

  server.registerTool(
    "add_to_taobao_cart",
    {
      title: "加入淘宝购物车",
      description:
        "把已搜索到的商品直接加入当前账号的淘宝购物车。可以按 preferred_options 选择规格；未提供时会选择页面上的第一个可用规格。此工具会修改购物车，但绝不会下单、提交订单或付款。",
      inputSchema: {
        browser_session_id: z
          .string()
          .min(20)
          .optional()
          .describe("真实淘宝 Provider 的已登录浏览器会话 ID"),
        product_id: z.string().min(1).describe("搜索工具返回的商品 ID"),
        preferred_options: z
          .array(z.string().min(1).max(80))
          .max(10)
          .optional()
          .describe("想要的颜色、尺码、套餐等规格；例如 [\"黑色\", \"M\"]"),
        quantity: z.number().int().min(1).max(10).default(1),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ browser_session_id, product_id, preferred_options, quantity }) => {
      try {
        const result = await catalog.addToCart({
          browserSessionId: browser_session_id,
          productId: product_id,
          preferredOptions: preferred_options,
          quantity,
        });
        return toolResult(result, `已将“${result.title}”加入购物车；没有下单或付款。`);
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: error instanceof Error ? error.message : "加入淘宝购物车失败",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "close_taobao_session",
    {
      title: "关闭淘宝浏览器会话",
      description: "使用完成后关闭指定淘宝浏览器会话，释放浏览器资源。不会退出或修改淘宝账号。",
      inputSchema: {
        browser_session_id: z.string().min(20),
      },
      annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ browser_session_id }) => {
      const closed = await catalog.closeSession(browser_session_id);
      return toolResult(
        { browserSessionId: browser_session_id, closed },
        closed ? "淘宝浏览器会话已关闭。" : "会话不存在或已经关闭。",
      );
    },
  );

  return server;
}
