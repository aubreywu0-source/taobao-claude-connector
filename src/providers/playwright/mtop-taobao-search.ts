import { createHash } from "node:crypto";
import type { BrowserContext, Page } from "playwright";
import type { Product } from "../../domain/product.js";

const MTOP_ORIGIN = "https://h5api.m.taobao.com";
const MTOP_API = "mtop.taobao.wsearch.appsearch";
const MTOP_VERSION = "1.0";
const MTOP_APP_KEY = "12574478";

type UnknownRecord = Record<string, unknown>;

export class TaobaoMtopError extends Error {
  constructor(
    message: string,
    readonly kind: "login_required" | "verification_required" | "unavailable",
  ) {
    super(message);
    this.name = "TaobaoMtopError";
  }
}

export function signMtop(token: string, timestamp: string, data: string): string {
  return createHash("md5")
    .update(`${token}&${timestamp}&${MTOP_APP_KEY}&${data}`)
    .digest("hex");
}

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined;
}

function asText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(" ");
  const record = asRecord(value);
  if (!record) return "";
  return ["text", "title", "value", "name"]
    .map((key) => asText(record[key]))
    .find(Boolean) ?? "";
}

function asNumber(value: unknown): number | undefined {
  const match = asText(value).replace(/,/gu, "").match(/\d+(?:\.\d{1,2})?/u);
  if (!match) return undefined;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeImageUrl(value: unknown): string | undefined {
  const text = asText(value);
  if (!text) return undefined;
  if (text.startsWith("//")) return `https:${text}`;
  return text;
}

function normalizeProductUrl(value: unknown, id: string): string {
  const text = asText(value);
  if (text.startsWith("//")) return `https:${text}`;
  if (/^https?:\/\//u.test(text)) return text;
  return `https://item.taobao.com/item.htm?id=${encodeURIComponent(id)}`;
}

export function parseMtopProducts(payload: unknown): Product[] {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  const rawItems = Array.isArray(data?.itemsArray) ? data.itemsArray : [];
  const seen = new Set<string>();
  const products: Product[] = [];

  for (const rawItem of rawItems) {
    const item = asRecord(rawItem);
    if (!item) continue;
    const id = asText(item.item_id ?? item.itemId ?? item.nid ?? item.id);
    const title = asText(item.title ?? item.raw_title ?? item.name);
    const priceBlock = asRecord(item.priceShowWithIcon ?? item.priceInfo);
    const price = asNumber(priceBlock?.price ?? item.price ?? item.view_price);
    if (!id || !title || price === undefined || seen.has(id)) continue;

    const shop = asRecord(item.shopInfo ?? item.shop_info ?? item.shop);
    const url = normalizeProductUrl(
      item.auctionURL ?? item.itemUrl ?? item.url ?? item.detailUrl,
      id,
    );
    const isTmall =
      item.isTmall === true ||
      url.includes("tmall.com") ||
      /天猫|tmall/iu.test(asText(shop?.shopType ?? item.shopType));
    const originalPrice = asNumber(
      priceBlock?.originPrice ?? priceBlock?.originalPrice ?? item.originalPrice,
    );
    const product: Product = {
      id,
      title,
      priceCny: price,
      salesText: asText(item.realSales ?? item.view_sales ?? item.sales) || "淘宝未提供销量",
      shopName: asText(shop?.title ?? shop?.nick ?? item.nick) || "淘宝店铺",
      shopType: isTmall ? "tmall" : "taobao",
      location: asText(item.provcity ?? item.location ?? item.item_loc) || "淘宝未提供所在地",
      shippingText: asText(item.shipping ?? item.postFee) || "请进入详情页确认配送",
      rating: 0,
      reviewCount: 0,
      tags: [],
      materials: [],
      colors: [],
      url,
      imageUrl: normalizeImageUrl(item.pic_path ?? item.picUrl ?? item.imageUrl),
      source: "taobao-mtop",
    };
    if (originalPrice !== undefined && originalPrice > price) {
      product.originalPriceCny = originalPrice;
    }
    seen.add(id);
    products.push(product);
  }
  return products;
}

function returnMessages(payload: unknown): string[] {
  const root = asRecord(payload);
  return Array.isArray(root?.ret) ? root.ret.map(asText).filter(Boolean) : [];
}

function requiresFreshToken(messages: string[]) {
  return messages.some((message) =>
    /TOKEN_EMPTY|TOKEN_EXPIRED|TOKEN_EXOIRED|ILLEGAL_ACCESS/iu.test(message),
  );
}

function requiresHumanVerification(messages: string[]) {
  return messages.some((message) =>
    /USER_VALIDATE|RGV587|CAPTCHA|安全验证|访问过于频繁/iu.test(message),
  );
}

function isSuccess(messages: string[]) {
  return messages.some((message) => /^SUCCESS(?::|$)/iu.test(message));
}

async function readToken(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies([`${MTOP_ORIGIN}/`]);
  const tokenCookie = cookies.find((cookie) => cookie.name === "_m_h5_tk");
  return tokenCookie?.value.split("_")[0] ?? "";
}

function createRequestUrl(keyword: string, limit: number, token: string) {
  const data = JSON.stringify({
    q: keyword,
    search_action: "initiative",
    page: "1",
    n: String(Math.max(10, Math.min(limit, 48))),
    sversion: "9.9.9",
  });
  const timestamp = Date.now().toString();
  const url = new URL(`/h5/${MTOP_API}/${MTOP_VERSION}/`, MTOP_ORIGIN);
  const parameters: Record<string, string> = {
    jsv: "2.7.4",
    appKey: MTOP_APP_KEY,
    t: timestamp,
    sign: signMtop(token, timestamp, data),
    api: MTOP_API,
    v: MTOP_VERSION,
    type: "originaljson",
    dataType: "json",
    H5Request: "true",
    data,
  };
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  return url.toString();
}

async function requestJson(page: Page, url: string): Promise<unknown> {
  const response = await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
    referer: "https://www.taobao.com/",
  });
  if (!response) throw new TaobaoMtopError("淘宝搜索接口没有返回响应。", "unavailable");
  const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
  try {
    return JSON.parse(text);
  } catch {
    throw new TaobaoMtopError("淘宝搜索接口暂时返回了无法识别的数据。", "unavailable");
  }
}

export async function searchTaobaoMtop(
  context: BrowserContext,
  keyword: string,
  limit: number,
): Promise<Product[]> {
  const apiPage = await context.newPage();
  try {
    let lastMessages: string[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const token = await readToken(context);
      const payload = await requestJson(apiPage, createRequestUrl(keyword, limit, token));
      const messages = returnMessages(payload);
      lastMessages = messages;
      if (isSuccess(messages)) return parseMtopProducts(payload);
      if (requiresHumanVerification(messages)) {
        throw new TaobaoMtopError(
          "淘宝要求人工完成安全验证。Connector 不会绕过验证码，请稍后重新登录后再试。",
          "verification_required",
        );
      }
      // The first request commonly refreshes _m_h5_tk through Set-Cookie. The
      // next attempt signs with the fresh token kept inside this browser context.
      if (requiresFreshToken(messages)) continue;
      break;
    }
    const detail = lastMessages[0] ? `（${lastMessages[0]}）` : "";
    throw new TaobaoMtopError(
      `淘宝登录状态没有准备好，请重新扫码登录后再试${detail}。`,
      "login_required",
    );
  } finally {
    await apiPage.close().catch(() => undefined);
  }
}
