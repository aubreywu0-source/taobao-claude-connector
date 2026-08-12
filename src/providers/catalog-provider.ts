import type {
  AddToCartInput,
  AddToCartResult,
  LoginStartResult,
  LoginStatusResult,
  Product,
  SearchProductsInput,
  SearchProductsResult,
} from "../domain/product.js";

export interface CatalogProvider {
  readonly name: "mock" | "playwright";
  search(input: SearchProductsInput): Promise<SearchProductsResult>;
  getProduct(productId: string, browserSessionId?: string): Promise<Product | null>;
  getProducts(productIds: string[], browserSessionId?: string): Promise<Product[]>;
  addToCart?(input: AddToCartInput): Promise<AddToCartResult>;
  startLogin?(): Promise<LoginStartResult>;
  checkLogin?(browserSessionId: string): Promise<LoginStatusResult>;
  getTakeoverScreenshot?(browserSessionId: string): Promise<Buffer>;
  takeoverClick?(browserSessionId: string, x: number, y: number): Promise<void>;
  takeoverDrag?(
    browserSessionId: string,
    points: Array<{ x: number; y: number; delayMs: number }>,
  ): Promise<void>;
  takeoverType?(browserSessionId: string, text: string): Promise<void>;
  takeoverPress?(browserSessionId: string, key: string): Promise<void>;
  closeSession?(browserSessionId: string): Promise<boolean>;
}
