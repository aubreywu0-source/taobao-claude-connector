import type {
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
  startLogin?(): Promise<LoginStartResult>;
  checkLogin?(browserSessionId: string): Promise<LoginStatusResult>;
  closeSession?(browserSessionId: string): Promise<boolean>;
}
