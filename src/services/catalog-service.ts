import type {
  AddToCartInput,
  ProductComparison,
  SearchProductsInput,
} from "../domain/product.js";
import type { CatalogProvider } from "../providers/catalog-provider.js";

export class CatalogService {
  constructor(private readonly provider: CatalogProvider) {}

  search(input: SearchProductsInput) {
    return this.provider.search(input);
  }

  getProduct(productId: string, browserSessionId?: string) {
    return this.provider.getProduct(productId, browserSessionId);
  }

  addToCart(input: AddToCartInput) {
    if (!this.provider.addToCart) {
      throw new Error("当前 Provider 不支持加入购物车。");
    }
    return this.provider.addToCart(input);
  }

  startLogin() {
    if (!this.provider.startLogin) {
      throw new Error("当前 Provider 不需要或不支持淘宝登录。请选择 playwright Provider。");
    }
    return this.provider.startLogin();
  }

  checkLogin(browserSessionId: string) {
    if (!this.provider.checkLogin) {
      throw new Error("当前 Provider 不支持登录状态检查。");
    }
    return this.provider.checkLogin(browserSessionId);
  }

  getTakeoverScreenshot(browserSessionId: string) {
    if (!this.provider.getTakeoverScreenshot) {
      throw new Error("当前 Provider 不支持人工验证页面。");
    }
    return this.provider.getTakeoverScreenshot(browserSessionId);
  }

  takeoverClick(browserSessionId: string, x: number, y: number) {
    if (!this.provider.takeoverClick) {
      throw new Error("当前 Provider 不支持人工验证页面。");
    }
    return this.provider.takeoverClick(browserSessionId, x, y);
  }

  takeoverDrag(
    browserSessionId: string,
    points: Array<{ x: number; y: number; delayMs: number }>,
  ) {
    if (!this.provider.takeoverDrag) {
      throw new Error("当前 Provider 不支持拖动操作。");
    }
    return this.provider.takeoverDrag(browserSessionId, points);
  }

  takeoverType(browserSessionId: string, text: string) {
    if (!this.provider.takeoverType) {
      throw new Error("当前 Provider 不支持人工验证页面。");
    }
    return this.provider.takeoverType(browserSessionId, text);
  }

  takeoverPress(browserSessionId: string, key: string) {
    if (!this.provider.takeoverPress) {
      throw new Error("当前 Provider 不支持人工验证页面。");
    }
    return this.provider.takeoverPress(browserSessionId, key);
  }

  closeSession(browserSessionId: string) {
    if (!this.provider.closeSession) return Promise.resolve(false);
    return this.provider.closeSession(browserSessionId);
  }

  async compare(
    productIds: string[],
    browserSessionId?: string,
  ): Promise<ProductComparison | null> {
    const products = await this.provider.getProducts(
      [...new Set(productIds)],
      browserSessionId,
    );
    if (products.length < 2) return null;

    const byPrice = [...products].sort((a, b) => a.priceCny - b.priceCny);
    const byRating = [...products].sort((a, b) => b.rating - a.rating);
    const scored = [...products].sort((a, b) => {
      const scoreA = a.rating * 20 + Math.log10(a.reviewCount + 1) * 4 - a.priceCny / 100;
      const scoreB = b.rating * 20 + Math.log10(b.reviewCount + 1) * 4 - b.priceCny / 100;
      return scoreB - scoreA;
    });

    const recommended = scored[0]!;
    const reasons = [
      `评分 ${recommended.rating.toFixed(1)}，共有 ${recommended.reviewCount} 条评价`,
      `价格 ¥${recommended.priceCny.toFixed(2)}`,
    ];
    if (recommended.id === byPrice[0]!.id) reasons.push("是本次对比中的最低价");
    if (recommended.id === byRating[0]!.id) reasons.push("是本次对比中的最高评分");

    return {
      products,
      lowestPriceProductId: byPrice[0]!.id,
      highestRatingProductId: byRating[0]!.id,
      recommendation: { productId: recommended.id, reasons },
    };
  }
}
