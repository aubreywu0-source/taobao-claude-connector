export type Product = {
  id: string;
  title: string;
  priceCny: number;
  originalPriceCny?: number;
  salesText: string;
  shopName: string;
  shopType: "tmall" | "taobao";
  location: string;
  shippingText: string;
  rating: number;
  reviewCount: number;
  tags: string[];
  materials: string[];
  colors: string[];
  url: string;
  imageUrl?: string;
  source: "mock" | "taobao-web" | "taobao-mtop";
};

export type SearchProductsInput = {
  query: string;
  browserSessionId?: string;
  minPrice?: number;
  maxPrice?: number;
  negativeKeywords?: string[];
  preferredKeywords?: string[];
  shopType?: "any" | "tmall" | "taobao";
  sort?: "relevance" | "price_asc" | "price_desc" | "rating_desc";
  limit?: number;
};

export type SearchProductsResult = {
  query: string;
  provider: "mock" | "playwright";
  mockData: boolean;
  total: number;
  products: Product[];
  notes: string[];
  currentUrl?: string;
  pageTitle?: string;
  pageTextPreview?: string;
  screenshotBase64?: string;
};

export type ProductComparison = {
  products: Product[];
  lowestPriceProductId: string;
  highestRatingProductId: string;
  recommendation: {
    productId: string;
    reasons: string[];
  };
};

export type AddToCartInput = {
  browserSessionId?: string;
  productId: string;
  preferredOptions?: string[];
  quantity?: number;
};

export type AddToCartResult = {
  provider: "mock" | "playwright";
  mockData: boolean;
  added: boolean;
  productId: string;
  title: string;
  quantity: number;
  selectedOptions: string[];
  cartUrl?: string;
  message: string;
};

export type LoginStartResult = {
  browserSessionId: string;
  status: "login_required" | "authenticated";
  expiresAt: string;
  screenshotBase64?: string;
  instructions: string[];
};

export type LoginStatusResult = {
  browserSessionId: string;
  status: "login_required" | "authenticated" | "expired";
  expiresAt?: string;
  currentUrl?: string;
  screenshotBase64?: string;
  message: string;
};
