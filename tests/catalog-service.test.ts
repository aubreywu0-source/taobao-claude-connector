import { describe, expect, it } from "vitest";
import { MockTaobaoProvider } from "../src/providers/mock-taobao-provider.js";
import { CatalogService } from "../src/services/catalog-service.js";

describe("CatalogService", () => {
  const service = new CatalogService(new MockTaobaoProvider());

  it("filters products by query and budget", async () => {
    const result = await service.search({ query: "白裙", maxPrice: 200 });
    expect(result.mockData).toBe(true);
    expect(result.products).toHaveLength(2);
    expect(result.products.every((product) => product.priceCny <= 200)).toBe(true);
  });

  it("compares products", async () => {
    const result = await service.compare(["mock-dress-001", "mock-dress-002"]);
    expect(result).not.toBeNull();
    expect(result?.lowestPriceProductId).toBe("mock-dress-001");
    expect(result?.highestRatingProductId).toBe("mock-dress-002");
  });

  it("rejects comparisons with fewer than two valid products", async () => {
    const result = await service.compare(["mock-dress-001", "missing"]);
    expect(result).toBeNull();
  });

  it("adds a product to the mock cart", async () => {
    const result = await service.addToCart({
      productId: "mock-dress-001",
      preferredOptions: ["奶油白", "M"],
      quantity: 2,
    });
    expect(result).toMatchObject({
      provider: "mock",
      mockData: true,
      added: true,
      productId: "mock-dress-001",
      quantity: 2,
    });
  });
});
