import { describe, expect, it } from "vitest";
import { numbering, actorInput, WORKSHOP_MAX_LINK_SECONDS, WORKSHOP_SESSION_SECONDS } from "../src/modules/platform/policy";
import { safeFilter, safeUpdate } from "../src/infrastructure/db/repositories/guards";
import { profile, workshopInput, date } from "../src/modules/platform/validation";
import { errorResponse, operationId } from "../src/infrastructure/http/api";
import { ConfigurationError } from "../src/infrastructure/config";
const orgId = "790908bc-a35f-4cd6-9372-9cd20af8ead1";
describe("IMP-04 documented local policies", () => {
  it("normalizes case, Unicode and whitespace while preserving reference punctuation", () => {
    expect(numbering("  dc-２０２６ /  a  ", "2026-03-31")).toEqual({ referenceNumber: "DC-2026 / A", fiscalYear: "2025-2026" });
    expect(numbering("DC-2026/A", "2026-04-01").fiscalYear).toBe("2026-2027");
    expect(numbering("DC-1", "2026-04-01").referenceNumber).not.toBe(numbering("DC/1", "2026-04-01").referenceNumber);
  });
  it("rejects control characters and normalization that exceeds the reference limit", () => {
    expect(() => numbering("DC\n001", "2026-11-01")).toThrow();
    expect(() => numbering("ß".repeat(64), "2026-11-01")).toThrow();
  });
  it("validates real calendar dates and grant/session bounds", () => {
    expect(() => date.parse("2026-02-29")).toThrow(); expect(date.parse("2024-02-29")).toBe("2024-02-29");
    expect(WORKSHOP_SESSION_SECONDS).toBeLessThan(WORKSHOP_MAX_LINK_SECONDS);
  });
});
describe("IMP-06/07 trust and repository boundaries", () => {
  it("rejects arbitrary actor kinds, injected query operators and immutable identity updates", () => {
    expect(() => actorInput.parse({ kind: "ADMIN", orgId })).toThrow();
    expect(() => actorInput.parse({ kind: "MANUFACTURER", orgId, userId: "someone", membershipId: orgId })).toThrow();
    for (const filter of [{ $where: "true" }, { _id: { $ne: null } }, { "profile.name": "test" }]) expect(() => safeFilter(filter, orgId)).toThrow();
    for (const fields of [{ orgId }, { _id: orgId }, { $set: { name: "x" } }, { "profile.name": "x" }]) expect(() => safeUpdate("workshops", fields)).toThrow();
    expect(() => safeUpdate("material_movement_events", { qtyDelta: "1" })).toThrow();
  });
  it("rejects privileged mass assignment in organization and workshop DTOs", () => {
    expect(() => profile.parse({ name: "A", ownerName: "B", orgId })).toThrow();
    expect(() => workshopInput.parse({ name: "A", processingType: "B", status: "ACTIVE" })).toThrow();
  });
  it("never exposes internal configuration or connection details in errors", async () => {
    for (const error of [new Error("mongodb+srv://sensitive:password@private.example"), new ConfigurationError()]) {
      const response = errorResponse(error), payload = await response.text();
      expect(payload).not.toContain("password"); expect(payload).not.toContain("private.example");
    }
  });
  it("reports malformed JSON and missing operation UUID as invalid requests", async () => {
    expect(errorResponse(new SyntaxError()).status).toBe(400);
    try { operationId(new Request("http://localhost:3000/api/v1/workshops")); throw new Error("Expected denial"); }
    catch (error) { expect(errorResponse(error).status).toBe(400); }
  });
});
