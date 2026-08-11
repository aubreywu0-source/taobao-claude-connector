import type { AppConfig } from "../config.js";
import type { CatalogProvider } from "./catalog-provider.js";
import { MockTaobaoProvider } from "./mock-taobao-provider.js";
import { PlaywrightTaobaoProvider } from "./playwright-taobao-provider.js";

export function createProvider(config: AppConfig): CatalogProvider {
  if (config.TAOBAO_PROVIDER === "playwright") {
    return new PlaywrightTaobaoProvider(config);
  }
  return new MockTaobaoProvider();
}
