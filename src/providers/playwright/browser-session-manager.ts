import { randomBytes } from "node:crypto";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import type { AppConfig } from "../../config.js";
import type { Product } from "../../domain/product.js";

export type BrowserSession = {
  id: string;
  context: BrowserContext;
  page: Page;
  expiresAt: number;
  products: Map<string, Product>;
  queue: Promise<void>;
};

export class BrowserSessionExpiredError extends Error {
  constructor() {
    super("浏览器会话不存在或已经过期，请重新调用 start_taobao_login。 ");
    this.name = "BrowserSessionExpiredError";
  }
}

export class BrowserSessionManager {
  private readonly sessions = new Map<string, BrowserSession>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(private readonly config: AppConfig) {
    this.cleanupTimer = setInterval(() => void this.cleanup(), 60_000);
    this.cleanupTimer.unref();
  }

  async create(): Promise<BrowserSession> {
    // This connector is intentionally single-user. Closing stale sessions before
    // launching a new Chromium instance keeps Railway's small memory allowance
    // from accumulating several full browser processes.
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)));

    const id = randomBytes(24).toString("base64url");
    const userDataDir = path.resolve(this.config.BROWSER_DATA_DIR, id);
    const context = await chromium.launchPersistentContext(userDataDir, {
      headless: this.config.BROWSER_HEADLESS,
      executablePath: this.config.BROWSER_EXECUTABLE_PATH,
      viewport: { width: 1280, height: 900 },
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
      extraHTTPHeaders: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7" },
      args: [
        "--disable-dev-shm-usage",
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--renderer-process-limit=4",
      ],
    });
    const page = context.pages()[0] ?? (await context.newPage());
    const session: BrowserSession = {
      id,
      context,
      page,
      expiresAt: this.nextExpiry(),
      products: new Map(),
      queue: Promise.resolve(),
    };
    this.sessions.set(id, session);
    return session;
  }

  get(id: string): BrowserSession {
    const session = this.sessions.get(id);
    if (!session || session.expiresAt <= Date.now()) {
      if (session) void this.close(id);
      throw new BrowserSessionExpiredError();
    }
    session.expiresAt = this.nextExpiry();
    return session;
  }

  async runExclusive<T>(id: string, operation: (session: BrowserSession) => Promise<T>): Promise<T> {
    const session = this.get(id);
    const previous = session.queue;
    let release!: () => void;
    session.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation(session);
    } finally {
      release();
    }
  }

  async close(id: string): Promise<boolean> {
    const session = this.sessions.get(id);
    if (!session) return false;
    this.sessions.delete(id);
    await session.context.close().catch(() => undefined);
    return true;
  }

  private nextExpiry() {
    return Date.now() + this.config.BROWSER_SESSION_TTL_MINUTES * 60_000;
  }

  private async cleanup() {
    const expired = [...this.sessions.values()]
      .filter((session) => session.expiresAt <= Date.now())
      .map((session) => session.id);
    await Promise.all(expired.map((id) => this.close(id)));
  }
}
