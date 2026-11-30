import { describe, expect, it } from "vitest";
import { dateLabel, rupees } from "../src/components/display";
describe("Exact UI presentation", () => {
  it("groups INR in the Indian convention without floating point conversion", () => {
    expect(rupees("123456789.12")).toBe("₹12,34,56,789.12");
    expect(rupees("99999999999999999999.99")).toBe("₹9,99,99,99,99,99,99,99,99,999.99");
  });
  it("distinguishes unknown value from known zero", () => { expect(rupees(null)).toBe("Not valued"); expect(rupees("0.00")).toBe("₹0.00"); });
  it("renders business dates independently of host timezone", () => { expect(dateLabel("2026-11-30")).toBe("30 Nov 2026"); expect(dateLabel(null)).toBe("Not set"); });
});
