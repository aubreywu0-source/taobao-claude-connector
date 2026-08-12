import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parseMtopProducts,
  signMtop,
} from "../src/providers/playwright/mtop-taobao-search.js";

describe("Taobao MTOP search", () => {
  it("creates the documented MTOP H5 signature", () => {
    const token = "abc123";
    const timestamp = "1723456789000";
    const data = JSON.stringify({ q: "亚麻衬衫" });
    const expected = createHash("md5")
      .update(`${token}&${timestamp}&12574478&${data}`)
      .digest("hex");
    expect(signMtop(token, timestamp, data)).toBe(expected);
  });

  it("parses current MTOP itemsArray fields without DOM selectors", () => {
    const products = parseMtopProducts({
      ret: ["SUCCESS::调用成功"],
      data: {
        itemsArray: [
          {
            item_id: "123456789",
            title: "夏季亚麻衬衫",
            pic_path: "//img.alicdn.com/example.jpg",
            priceShowWithIcon: { price: "89.90", originPrice: "129.00" },
            realSales: "800+人付款",
            shopInfo: { title: "示例天猫店", shopType: "tmall" },
            auctionURL: "//detail.tmall.com/item.htm?id=123456789",
            provcity: "浙江 杭州",
          },
        ],
      },
    });

    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      id: "123456789",
      title: "夏季亚麻衬衫",
      priceCny: 89.9,
      originalPriceCny: 129,
      salesText: "800+人付款",
      shopName: "示例天猫店",
      shopType: "tmall",
      imageUrl: "https://img.alicdn.com/example.jpg",
      source: "taobao-mtop",
    });
  });

  it("skips malformed and duplicate items", () => {
    const products = parseMtopProducts({
      data: {
        itemsArray: [
          { item_id: "1", title: "有效商品", price: "12.5" },
          { item_id: "1", title: "重复商品", price: "13" },
          { item_id: "2", title: "缺价格" },
        ],
      },
    });
    expect(products.map((product) => product.id)).toEqual(["1"]);
  });
});
