import type { AppConfig } from "../config.js";
import type {
  LoginStartResult,
  LoginStatusResult,
  Product,
  SearchProductsInput,
  SearchProductsResult,
} from "../domain/product.js";
import type { CatalogProvider } from "./catalog-provider.js";
import {
  BrowserSessionExpiredError,
  BrowserSessionManager,
  type BrowserSession,
} from "./playwright/browser-session-manager.js";

const LOGIN_URL = "https://login.taobao.com/member/login.jhtml";
const HOME_URL = "https://www.taobao.com/";
const SEARCH_URL = "https://s.taobao.com/search";

type ExtractedCard = {
  id: string;
  title: string;
  priceCny: number;
  salesText: string;
  shopName: string;
  location: string;
  shippingText: string;
  url: string;
  imageUrl?: string;
};

type CookieLike = {
  name: string;
  value: string;
};

export function hasAuthenticatedTaobaoCookies(cookies: readonly CookieLike[]): boolean {
  // cookie2 and _tb_token_ are also issued to anonymous visitors, so they must
  // never be treated as proof that a Taobao account is signed in.
  const identityCookieNames = new Set(["tracknick", "lgc", "sn", "_nk_"]);
  return cookies.some(
    (cookie) => identityCookieNames.has(cookie.name) && cookie.value.trim().length > 0,
  );
}

export class PlaywrightTaobaoProvider implements CatalogProvider {
  readonly name = "playwright" as const;
  private readonly sessions: BrowserSessionManager;

  constructor(config: AppConfig) {
    this.sessions = new BrowserSessionManager(config);
  }

  async startLogin(): Promise<LoginStartResult> {
    const session = await this.sessions.create();
    await session.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await this.openQrLogin(session).catch(() => undefined);
    await session.page.waitForTimeout(1_500);
    const authenticated = await this.isAuthenticated(session);
    const screenshot = await session.page.screenshot({ type: "png", fullPage: false });

    return {
      browserSessionId: session.id,
      status: authenticated ? "authenticated" : "login_required",
      expiresAt: new Date(session.expiresAt).toISOString(),
      screenshotBase64: screenshot.toString("base64"),
      instructions: authenticated
        ? ["淘宝已经登录，可以直接搜索商品。"]
        : [
            "请用淘宝手机 App 扫描截图中的二维码。",
            "如果正在同一部手机上使用 Claude，请保存二维码图片后，在淘宝扫一扫中从相册识别。",
            "扫码完成后调用 check_taobao_login；不要把淘宝密码发送给 Claude。",
          ],
    };
  }

  async checkLogin(browserSessionId: string): Promise<LoginStatusResult> {
    try {
      return await this.sessions.runExclusive(browserSessionId, async (session) => {
        const authenticated = await this.isAuthenticated(session);
        const screenshot = await session.page.screenshot({ type: "png", fullPage: false });
        return {
          browserSessionId,
          status: authenticated ? "authenticated" : "login_required",
          expiresAt: new Date(session.expiresAt).toISOString(),
          currentUrl: session.page.url(),
          screenshotBase64: screenshot.toString("base64"),
          message: authenticated
            ? "淘宝登录成功，现在可以进行实时搜索。"
            : "淘宝登录尚未完成。已附上当前淘宝页面截图，请让用户根据截图完成淘宝官方验证；不要声称已经登录。",
        };
      });
    } catch (error) {
      if (error instanceof BrowserSessionExpiredError) {
        return {
          browserSessionId,
          status: "expired",
          message: error.message,
        };
      }
      throw error;
    }
  }

  getTakeoverScreenshot(browserSessionId: string): Promise<Buffer> {
    return this.sessions.runExclusive(browserSessionId, async (session) => {
      await this.assertTakeoverAllowed(session);
      return session.page.screenshot({ type: "png", fullPage: false });
    });
  }

  takeoverClick(browserSessionId: string, x: number, y: number): Promise<void> {
    return this.sessions.runExclusive(browserSessionId, async (session) => {
      await this.assertTakeoverAllowed(session);
      await session.page.mouse.click(Math.round(x), Math.round(y));
      await session.page.waitForTimeout(500);
    });
  }

  takeoverType(browserSessionId: string, text: string): Promise<void> {
    return this.sessions.runExclusive(browserSessionId, async (session) => {
      await this.assertTakeoverAllowed(session);
      await session.page.keyboard.insertText(text);
      await session.page.waitForTimeout(300);
    });
  }

  takeoverPress(browserSessionId: string, key: string): Promise<void> {
    return this.sessions.runExclusive(browserSessionId, async (session) => {
      await this.assertTakeoverAllowed(session);
      await session.page.keyboard.press(key);
      await session.page.waitForTimeout(300);
    });
  }

  closeSession(browserSessionId: string): Promise<boolean> {
    return this.sessions.close(browserSessionId);
  }

  async search(input: SearchProductsInput): Promise<SearchProductsResult> {
    if (!input.browserSessionId) {
      throw new Error("真实淘宝搜索需要 browser_session_id。请先调用 start_taobao_login。 ");
    }
    return this.sessions.runExclusive(input.browserSessionId, async (session) => {
      if (!(await this.isAuthenticated(session))) {
        throw new Error("淘宝尚未登录。请先扫码并调用 check_taobao_login。 ");
      }

      const searchUrl = new URL(SEARCH_URL);
      searchUrl.searchParams.set("q", input.query);
      await session.page.goto(searchUrl.toString(), {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });
      await session.page.waitForTimeout(2_500);
      await this.throwIfVerificationRequired(session);

      let cards = await this.extractProductCards(session);
      cards = this.applyFilters(cards, input).slice(0, input.limit ?? 10);
      const products = cards.map((card): Product => {
        const product: Product = {
          ...card,
          shopType: card.url.includes("tmall.com") ? "tmall" : "taobao",
          rating: 0,
          reviewCount: 0,
          tags: [],
          materials: [],
          colors: [],
          source: "taobao-web",
        };
        session.products.set(product.id, product);
        return product;
      });

      return {
        query: input.query,
        provider: "playwright",
        mockData: false,
        total: products.length,
        products,
        notes: [
          "结果来自当前浏览器会话中的淘宝搜索页面。",
          "淘宝页面结构和个性化推荐会变化；评分或评价数为0表示搜索页没有可靠提供该字段。",
        ],
      };
    });
  }

  async getProduct(productId: string, browserSessionId?: string): Promise<Product | null> {
    if (!browserSessionId) return null;
    return this.sessions.runExclusive(browserSessionId, async (session) => {
      const cached = session.products.get(productId);
      if (!cached) return null;
      await session.page.goto(cached.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await session.page.waitForTimeout(1_500);
      await this.throwIfVerificationRequired(session);

      const details = await session.page.evaluate(() => {
        const bodyText = document.body?.innerText ?? "";
        const image = document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content;
        const title =
          document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content ||
          document.title;
        return { bodyText: bodyText.slice(0, 20_000), image, title };
      });
      const priceMatch = details.bodyText.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/u);
      const updated: Product = {
        ...cached,
        title: details.title || cached.title,
        priceCny: priceMatch ? Number(priceMatch[1]) : cached.priceCny,
        imageUrl: details.image || cached.imageUrl,
        materials: this.findTerms(details.bodyText, ["棉", "亚麻", "羊毛", "真丝", "聚酯纤维", "锦纶"]),
        colors: this.findTerms(details.bodyText, ["白色", "黑色", "蓝色", "粉色", "红色", "绿色", "卡其色"]),
      };
      session.products.set(productId, updated);
      return updated;
    });
  }

  async getProducts(productIds: string[], browserSessionId?: string): Promise<Product[]> {
    if (!browserSessionId) return [];
    const session = this.sessions.get(browserSessionId);
    return productIds.flatMap((id) => {
      const product = session.products.get(id);
      return product ? [product] : [];
    });
  }

  private async openQrLogin(session: BrowserSession) {
    const qrText = session.page.getByText("扫码登录", { exact: false }).first();
    if (await qrText.isVisible({ timeout: 3_000 })) await qrText.click();
  }

  private async isAuthenticated(session: BrowserSession): Promise<boolean> {
    const cookies = await session.context.cookies([HOME_URL]);
    return hasAuthenticatedTaobaoCookies(cookies);
  }

  private async assertTakeoverAllowed(session: BrowserSession) {
    if (await this.isAuthenticated(session)) {
      throw new Error("淘宝已经登录，人工验证页面已自动关闭。");
    }
    const hostname = new URL(session.page.url()).hostname.toLowerCase();
    const allowed =
      hostname === "taobao.com" ||
      hostname.endsWith(".taobao.com") ||
      hostname === "alibaba.com" ||
      hostname.endsWith(".alibaba.com") ||
      hostname === "alicdn.com" ||
      hostname.endsWith(".alicdn.com");
    if (!allowed) throw new Error("当前页面不是受信任的淘宝验证页面。");
  }

  private async throwIfVerificationRequired(session: BrowserSession) {
    const text = await session.page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
    if (/安全验证|滑动验证|请输入验证码|访问过于频繁/u.test(text)) {
      throw new Error("淘宝要求人工完成安全验证。请稍后重试；Connector 不会绕过验证码。 ");
    }
  }

  private async extractProductCards(session: BrowserSession): Promise<ExtractedCard[]> {
    return session.page.evaluate(() => {
      const anchors = Array.from(
        document.querySelectorAll<HTMLAnchorElement>(
          'a[href*="item.taobao.com/item.htm"], a[href*="detail.tmall.com/item.htm"]',
        ),
      );
      const seen = new Set<string>();
      const results: ExtractedCard[] = [];

      for (const anchor of anchors) {
        let url: URL;
        try {
          url = new URL(anchor.href, location.href);
        } catch {
          continue;
        }
        const id = url.searchParams.get("id");
        if (!id || seen.has(id)) continue;

        let container: HTMLElement | null = anchor;
        let selectedText = anchor.innerText.trim();
        for (let depth = 0; depth < 7 && container?.parentElement; depth += 1) {
          const parent: HTMLElement = container.parentElement;
          const text = parent.innerText?.trim() ?? "";
          if (/[¥￥]\s*\d/u.test(text) && text.length >= 15 && text.length <= 1_500) {
            selectedText = text;
            container = parent;
            if (/已售|付款|人购买|包邮/u.test(text)) break;
          } else if (text.length > 1_500) {
            break;
          } else {
            container = parent;
          }
        }

        const priceMatch = selectedText.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/u);
        if (!priceMatch) continue;
        const image = (container ?? anchor).querySelector<HTMLImageElement>("img");
        const lines = selectedText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const title =
          anchor.getAttribute("title") ||
          image?.alt ||
          lines.find((line) => line.length >= 6 && !/[¥￥]\s*\d/u.test(line)) ||
          "淘宝商品";
        const salesText = lines.find((line) => /已售|付款|人购买/u.test(line)) ?? "搜索页未提供销量";
        const shippingText = lines.find((line) => /包邮|运费|发货/u.test(line)) ?? "请进入详情页确认配送";
        const locationText = lines.find((line) => /北京|上海|天津|重庆|广东|浙江|江苏|福建|山东|四川|河北|河南|湖北|湖南|安徽|江西|陕西|辽宁|吉林|黑龙江|广西|云南|贵州|甘肃|新疆|内蒙古|海南/u.test(line)) ?? "搜索页未提供所在地";
        const shopName =
          lines.find(
            (line) =>
              line !== title &&
              line !== salesText &&
              line.length >= 2 &&
              line.length <= 30 &&
              !/[¥￥]\s*\d/u.test(line),
          ) ?? "淘宝店铺";

        seen.add(id);
        results.push({
          id,
          title,
          priceCny: Number(priceMatch[1]),
          salesText,
          shopName,
          location: locationText,
          shippingText,
          url: url.toString(),
          imageUrl: image?.currentSrc || image?.src || undefined,
        });
      }
      return results.slice(0, 60);
    });
  }

  private applyFilters(cards: ExtractedCard[], input: SearchProductsInput): ExtractedCard[] {
    const negative = (input.negativeKeywords ?? []).map((item) => item.toLowerCase());
    let filtered = cards.filter((card) => {
      if (input.minPrice !== undefined && card.priceCny < input.minPrice) return false;
      if (input.maxPrice !== undefined && card.priceCny > input.maxPrice) return false;
      if (input.shopType === "tmall" && !card.url.includes("tmall.com")) return false;
      if (input.shopType === "taobao" && card.url.includes("tmall.com")) return false;
      const text = `${card.title} ${card.shopName}`.toLowerCase();
      return !negative.some((keyword) => text.includes(keyword));
    });
    const sort = input.sort ?? "relevance";
    if (sort === "price_asc") filtered = filtered.sort((a, b) => a.priceCny - b.priceCny);
    if (sort === "price_desc") filtered = filtered.sort((a, b) => b.priceCny - a.priceCny);
    return filtered;
  }

  private findTerms(text: string, terms: string[]): string[] {
    return terms.filter((term) => text.includes(term));
  }
}
