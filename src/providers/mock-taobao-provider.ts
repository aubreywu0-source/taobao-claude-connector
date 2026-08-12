import type {
  AddToCartInput,
  AddToCartResult,
  Product,
  SearchProductsInput,
  SearchProductsResult,
} from "../domain/product.js";
import type { CatalogProvider } from "./catalog-provider.js";

const products: Product[] = [
  {
    id: "mock-dress-001",
    title: "法式白色海边度假吊带长裙 显瘦收腰",
    priceCny: 189,
    originalPriceCny: 259,
    salesText: "已售 2,000+",
    shopName: "海盐假日女装",
    shopType: "taobao",
    location: "广东广州",
    shippingText: "48小时内发货，支持7天无理由",
    rating: 4.8,
    reviewCount: 1260,
    tags: ["海边", "度假", "显瘦", "收腰", "白裙"],
    materials: ["棉", "粘纤"],
    colors: ["米白", "奶油白"],
    url: "https://item.taobao.com/item.htm?id=mock-dress-001",
    source: "mock",
  },
  {
    id: "mock-dress-002",
    title: "亚麻混纺白色连衣裙 法式方领旅行长裙",
    priceCny: 299,
    originalPriceCny: 399,
    salesText: "已售 800+",
    shopName: "LUMI原创设计",
    shopType: "tmall",
    location: "浙江杭州",
    shippingText: "24小时内发货，运费险",
    rating: 4.9,
    reviewCount: 542,
    tags: ["亚麻", "方领", "旅行", "白裙", "原创"],
    materials: ["亚麻", "棉"],
    colors: ["本白"],
    url: "https://detail.tmall.com/item.htm?id=mock-dress-002",
    source: "mock",
  },
  {
    id: "mock-dress-003",
    title: "白色泡泡袖短款连衣裙 小个子沙滩裙",
    priceCny: 139,
    originalPriceCny: 199,
    salesText: "已售 5,000+",
    shopName: "小岛衣橱",
    shopType: "taobao",
    location: "江苏苏州",
    shippingText: "72小时内发货，支持7天无理由",
    rating: 4.6,
    reviewCount: 3218,
    tags: ["泡泡袖", "小个子", "沙滩", "白裙"],
    materials: ["聚酯纤维"],
    colors: ["纯白"],
    url: "https://item.taobao.com/item.htm?id=mock-dress-003",
    source: "mock",
  },
  {
    id: "mock-jacket-001",
    title: "户外防风轻薄冲锋衣 女款旅行外套",
    priceCny: 269,
    originalPriceCny: 359,
    salesText: "已售 1,000+",
    shopName: "山岚户外旗舰店",
    shopType: "tmall",
    location: "福建泉州",
    shippingText: "24小时内发货，运费险",
    rating: 4.9,
    reviewCount: 903,
    tags: ["户外", "防风", "轻薄", "旅行", "冲锋衣"],
    materials: ["锦纶"],
    colors: ["奶白", "树莓粉", "雾蓝"],
    url: "https://detail.tmall.com/item.htm?id=mock-jacket-001",
    source: "mock",
  },
  {
    id: "mock-bag-001",
    title: "大容量旅行托特包 可登机防泼水",
    priceCny: 88,
    salesText: "已售 10,000+",
    shopName: "慢游箱包",
    shopType: "taobao",
    location: "河北保定",
    shippingText: "48小时内发货，支持7天无理由",
    rating: 4.7,
    reviewCount: 6821,
    tags: ["大容量", "旅行", "登机", "防泼水", "托特包"],
    materials: ["尼龙"],
    colors: ["黑色", "米白", "卡其"],
    url: "https://item.taobao.com/item.htm?id=mock-bag-001",
    source: "mock",
  },
];

function includesAny(product: Product, keywords: string[]): boolean {
  const haystack = [
    product.title,
    product.shopName,
    ...product.tags,
    ...product.materials,
    ...product.colors,
  ]
    .join(" ")
    .toLocaleLowerCase("zh-CN");
  return keywords.some((keyword) =>
    haystack.includes(keyword.toLocaleLowerCase("zh-CN")),
  );
}

function relevanceScore(product: Product, input: SearchProductsInput): number {
  const queryTokens = input.query
    .split(/[\s,，、]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
  const preferred = input.preferredKeywords ?? [];
  const matchCount = [...queryTokens, ...preferred].filter((keyword) =>
    includesAny(product, [keyword]),
  ).length;
  return matchCount * 10 + product.rating + Math.log10(product.reviewCount + 1);
}

export class MockTaobaoProvider implements CatalogProvider {
  readonly name = "mock" as const;

  async search(input: SearchProductsInput): Promise<SearchProductsResult> {
    const negativeKeywords = input.negativeKeywords ?? [];
    const queryTokens = input.query
      .split(/[\s,，、]+/u)
      .map((item) => item.trim())
      .filter(Boolean);

    let filtered = products.filter((product) => {
      if (input.minPrice !== undefined && product.priceCny < input.minPrice) {
        return false;
      }
      if (input.maxPrice !== undefined && product.priceCny > input.maxPrice) {
        return false;
      }
      if (input.shopType && input.shopType !== "any" && product.shopType !== input.shopType) {
        return false;
      }
      if (negativeKeywords.length > 0 && includesAny(product, negativeKeywords)) {
        return false;
      }
      return queryTokens.length === 0 || includesAny(product, queryTokens);
    });

    const sort = input.sort ?? "relevance";
    filtered = filtered.sort((a, b) => {
      if (sort === "price_asc") return a.priceCny - b.priceCny;
      if (sort === "price_desc") return b.priceCny - a.priceCny;
      if (sort === "rating_desc") return b.rating - a.rating;
      return relevanceScore(b, input) - relevanceScore(a, input);
    });

    const limited = filtered.slice(0, input.limit ?? 10);
    return {
      query: input.query,
      provider: "mock",
      mockData: true,
      total: limited.length,
      products: limited,
      notes: [
        "当前使用内置模拟商品，仅用于验证 Claude Connector 调用链路。",
        "商品名称、价格、店铺和链接均不是实时淘宝结果。",
      ],
    };
  }

  async getProduct(productId: string, _browserSessionId?: string): Promise<Product | null> {
    return products.find((product) => product.id === productId) ?? null;
  }

  async getProducts(productIds: string[], _browserSessionId?: string): Promise<Product[]> {
    const index = new Map(products.map((product) => [product.id, product]));
    return productIds.flatMap((id) => {
      const product = index.get(id);
      return product ? [product] : [];
    });
  }

  async addToCart(input: AddToCartInput): Promise<AddToCartResult> {
    const product = products.find((item) => item.id === input.productId);
    if (!product) throw new Error(`找不到商品：${input.productId}`);
    return {
      provider: "mock",
      mockData: true,
      added: true,
      productId: product.id,
      title: product.title,
      quantity: input.quantity ?? 1,
      selectedOptions: input.preferredOptions ?? [],
      message: "模拟环境已演示加入购物车；没有修改真实淘宝购物车。",
    };
  }
}

export const mockProducts = products;
