import { describe, expect, it } from "vitest";
import { visualPercent } from "../src/components/visual-geometry";
describe("Material chart geometry preserves authoritative labels", () => {
  it("supports decimal KG and values beyond safe floating point integers", () => {
    expect(visualPercent("0.125", "0.5")).toBe(25);
    expect(visualPercent("99999999999999999999.99", "99999999999999999999.99")).toBe(100);
    expect(visualPercent("320", "500")).toBe(64);
  });
  it("bounds overshoots and avoids invented geometry for invalid/unknown bases", () => {
    expect(visualPercent("120", "100")).toBe(100);
    expect(visualPercent("1", "0")).toBe(0);
    expect(visualPercent("-10", "100")).toBe(0);
    expect(visualPercent("Unknown", "100")).toBe(0);
  });
});
