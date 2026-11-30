import { describe, expect, it } from "vitest";
import { tenantContext } from "../src/infrastructure/db/repositories/tenant";
describe("tenant boundary", () => {
  it("requires a UUID and freezes the resolved context", () => {
    expect(() => tenantContext("other-company")).toThrow();
    expect(() => tenantContext('{"$ne":null}')).toThrow();
    const context = tenantContext("18a2ed62-9969-4ac5-9b72-e83a496254ff");
    expect(Object.isFrozen(context)).toBe(true);
  });
});
