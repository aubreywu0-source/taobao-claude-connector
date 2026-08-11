import { describe, expect, it } from "vitest";
import { hasAuthenticatedTaobaoCookies } from "../src/providers/playwright-taobao-provider.js";

describe("Taobao authentication detection", () => {
  it("does not mistake anonymous visitor cookies for a signed-in account", () => {
    expect(
      hasAuthenticatedTaobaoCookies([
        { name: "cookie2", value: "visitor-cookie" },
        { name: "_tb_token_", value: "visitor-token" },
      ]),
    ).toBe(false);
  });

  it("accepts an account identity cookie after QR login", () => {
    expect(
      hasAuthenticatedTaobaoCookies([
        { name: "cookie2", value: "visitor-cookie" },
        { name: "tracknick", value: "signed-in-user" },
      ]),
    ).toBe(true);
  });
});
