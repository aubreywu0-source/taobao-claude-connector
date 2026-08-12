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

  takeoverDrag(
    browserSessionId: string,
    points: Array<{ x: number; y: number; delayMs: number }>,
  ): Promise<void> {
    return this.sessions.runExclusive(browserSessionId, async (session) => {
      await this.assertTakeoverAllowed(session);
      const first = points[0];
      if (!first) throw new Error("没有收到拖动轨迹。");
      await session.page.mouse.move(first.x, first.y);
      await session.page.mouse.down();
      try {
        for (const point of points.slice(1)) {
          await session.page.waitForTimeout(Math.max(0, Math.min(point.delayMs, 150)));
          await session.page.mouse.move(point.x, point.y);
        }
      } finally {
        await session.page.mouse.up();
      }
      await session.page.waitForTimeout(1_000);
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
      let searchReady = await this.waitForSearchResults(session, 20_000);
      if (!searchReady) {
        await session.page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
        searchReady = await this.waitForSearchResults(session, 10_000);
      }
      for (let index = 0; index < 3; index += 1) {
        await session.page.mouse.wheel(0, 700);
        await session.page.waitForTimeout(700);
      }
      await session.page.mouse.wheel(0, -2_100);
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

      const diagnostic =
        products.length === 0
          ? await session.page.evaluate(() => ({
              title: document.title,
              text: (document.body?.innerText ?? "").replace(/\s+/gu, " ").slice(0, 600),
            }))
          : undefined;
      const screenshot =
        products.length === 0
          ? await session.page.screenshot({ type: "png", fullPage: false })
          : undefined;

      return {
        query: input.query,
        provider: "playwright",
        mockData: false,
        total: products.length,
        products,
        notes: [
          "结果来自当前浏览器会话中的淘宝搜索页面。",
          "淘宝页面结构和个性化推荐会变化；评分或评价数为0表示搜索页没有可靠提供该字段。",
          ...(products.length === 0
            ? ["没有解析到商品，已附上当前搜索页面截图和诊断信息；不要声称淘宝没有该商品。"]
            : []),
        ],
        currentUrl: session.page.url(),
        pageTitle: diagnostic?.title,
        pageTextPreview: diagnostic?.text,
        screenshotBase64: screenshot?.toString("base64"),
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
    if (!hasAuthenticatedTaobaoCookies(cookies)) return false;
    // Taobao can set account identity cookies before its secondary verification
    // page is completed. Do not close the human takeover page at that point.
    return !(await this.isVerificationPage(session));
  }

  private async assertTakeoverAllowed(session: BrowserSession) {
    const hostname = new URL(session.page.url()).hostname.toLowerCase();
    const allowed =
      hostname === "taobao.com" ||
      hostname.endsWith(".taobao.com") ||
      hostname === "alibaba.com" ||
      hostname.endsWith(".alibaba.com") ||
      hostname === "alicdn.com" ||
      hostname.endsWith(".alicdn.com");
    if (!allowed) throw new Error("当前页面不是受信任的淘宝验证页面。");
    if ((await this.isAuthenticated(session)) && !(await this.isVerificationPage(session))) {
      throw new Error("淘宝已经登录，人工验证页面已自动关闭。");
    }
  }

  private async isVerificationPage(session: BrowserSession) {
    const url = session.page.url().toLowerCase();
    if (/login|passport|verify|security|member\/login/u.test(url)) return true;
    const text = await session.page
      .locator("body")
      .innerText({ timeout: 3_000 })
      .catch(() => "");
    return /验证身份|手机验证码|拍摄脸部|安全验证|滑动验证|请输入验证码|立即验证|本人操作/u.test(
      text,
    );
  }

  private async throwIfVerificationRequired(session: BrowserSession) {
    const text = await session.page.locator("body").innerText({ timeout: 5_000 }).catch(() => "");
    if (/安全验证|滑动验证|请输入验证码|访问过于频繁/u.test(text)) {
      throw new Error("淘宝要求人工完成安全验证。请稍后重试；Connector 不会绕过验证码。 ");
    }
  }

  private async waitForSearchResults(session: BrowserSession, timeout: number) {
    await session.page.waitForLoadState("load", { timeout: 5_000 }).catch(() => undefined);
    return session.page
      .waitForFunction(
        () => {
          const text = document.body?.innerText ?? "";
          const hasPrice = /[¥￥]\s*\d/u.test(text);
          const hasCards = Boolean(
            document.querySelector(
              'a[href*="item.taobao.com"], a[href*="detail.tmall.com"], [class*="doubleCardWrapper"], [class*="itemCard"], [data-itemid], [data-nid]',
            ),
          );
          return text.length > 200 && hasPrice && hasCards;
        },
        undefined,
        { timeout, polling: 500 },
      )
      .then(() => true)
      .catch(() => false);
  }

  private async extractProductCards(session: BrowserSession): Promise<ExtractedCard[]> {
    return session.page.evaluate(() => {
      const seen = new Set<string>();
      const results: ExtractedCard[] = [];

      const linkSelector = [
        'a[href*="item.taobao.com"]',
        'a[href*="detail.tmall.com"]',
        'a[href*="click.simba.taobao.com"]',
        'a[href*="uland.taobao.com"]',
      ].join(",");

      const hashId = (value: string) => {
        let hash = 2166136261;
        for (let index = 0; index < value.length; index += 1) {
          hash ^= value.charCodeAt(index);
          hash = Math.imul(hash, 16777619);
        }
        return `dom-${(hash >>> 0).toString(36)}`;
      };

      const itemIdFrom = (url: URL, element: HTMLElement) => {
        for (const key of ["id", "itemId", "item_id", "auctionId", "nid"]) {
          const value = url.searchParams.get(key);
          if (value && /^\d{5,}$/u.test(value)) return value;
        }
        const decoded = decodeURIComponent(url.href);
        const nestedMatch = decoded.match(/(?:[?&]|%3F|%26)(?:id|itemId|item_id|auctionId|nid)(?:=|%3D)(\d{5,})/iu);
        if (nestedMatch?.[1]) return nestedMatch[1];
        let current: HTMLElement | null = element;
        for (let depth = 0; depth < 5 && current; depth += 1) {
          for (const attribute of ["data-itemid", "data-item-id", "data-nid", "data-id"]) {
            const value = current.getAttribute(attribute);
            if (value && /^\d{5,}$/u.test(value)) return value;
          }
          current = current.parentElement;
        }
        return hashId(url.href);
      };

      const addCandidate = (anchor: HTMLAnchorElement, preferredContainer?: HTMLElement) => {
        let url: URL;
        try {
          url = new URL(anchor.href, location.href);
        } catch {
          return;
        }

        let container: HTMLElement | null = preferredContainer ?? anchor;
        let selectedText = container.innerText?.trim() || anchor.innerText.trim();
        if (!preferredContainer) {
          for (let depth = 0; depth < 8 && container?.parentElement; depth += 1) {
            const parent: HTMLElement = container.parentElement;
            const text = parent.innerText?.trim() ?? "";
            if (/[¥￥]\s*\d/u.test(text) && text.length >= 8 && text.length <= 2_000) {
              selectedText = text;
              container = parent;
              if (/已售|付款|人购买|包邮|店铺/u.test(text)) break;
            } else if (text.length > 2_000) {
              break;
            } else {
              container = parent;
            }
          }
        }

        const priceMatch = selectedText.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/u);
        if (!priceMatch) return;
        const id = itemIdFrom(url, container ?? anchor);
        if (seen.has(id)) return;

        const image = (container ?? anchor).querySelector<HTMLImageElement>("img") || anchor.querySelector("img");
        const lines = selectedText
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const title =
          anchor.getAttribute("title") ||
          image?.alt ||
          lines.find((line) => line.length >= 5 && !/[¥￥]\s*\d/u.test(line)) ||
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
              line.length <= 40 &&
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
      };

      const cardSelectors = [
        '[class*="doubleCardWrapper"]',
        '[class*="itemCard"]',
        '[class*="Card--"]',
        "[data-itemid]",
        "[data-nid]",
      ].join(",");
      for (const card of Array.from(document.querySelectorAll<HTMLElement>(cardSelectors))) {
        const anchor = card.matches("a")
          ? (card as HTMLAnchorElement)
          : card.querySelector<HTMLAnchorElement>(linkSelector);
        if (anchor) addCandidate(anchor, card);
      }

      for (const anchor of Array.from(document.querySelectorAll<HTMLAnchorElement>(linkSelector))) {
        addCandidate(anchor);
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
