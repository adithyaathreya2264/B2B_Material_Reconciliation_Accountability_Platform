import { describe, expect, it } from "vitest";
import { reconcileLine, type LineEvidence } from "../src/modules/reconciliation/domain/reconcile";
import { money, quantity, unitValue } from "../src/modules/materials/domain/decimal";

const base: LineEvidence = { lineId: "brackets", unit: "PCS", dispatched: "500", acknowledged: null,
  unitMaterialValue: "150", receipts: [], reports: [] };

describe("documented golden workflow", () => {
  it("keeps claims independent, waits for inspection and resolves the shortage on actual receipt", () => {
    expect(reconcileLine(base)).toMatchObject({ outstanding: "500", workshopRemaining: null });
    const claimed: LineEvidence = { ...base, acknowledged: "500", reports: [{ id: "return1", quantity: "350" }] };
    expect(reconcileLine(claimed)).toMatchObject({ outstanding: "500", workshopRemaining: "150", pending: "350", conflicts: [] });
    const received: LineEvidence = { ...claimed, receipts: [{ id: "receipt1", accepted: "300", rejected: "20", reportId: "return1" }] };
    expect(reconcileLine(received)).toMatchObject({ outstanding: "180", pending: "30", conflicts: [] });
    const inspected = { ...received, reports: [{ ...claimed.reports[0], inspectionComplete: true }] };
    expect(reconcileLine(inspected)).toMatchObject({ outstanding: "180", outstandingValue: "27000.00", pending: "0",
      conflicts: [{ family: "RETURN_MISMATCH", quantity: "30", estimatedValue: "4500.00" }] });
    const corrected = { ...inspected, receipts: [...received.receipts, { id: "receipt2", accepted: "30", rejected: "0", reportId: "return1" }] };
    expect(reconcileLine(corrected)).toMatchObject({ outstanding: "150", outstandingValue: "22500.00", conflicts: [], canClose: false });
    expect(reconcileLine({ ...corrected, reports: [...corrected.reports, { id: "return2", quantity: "150" }],
      receipts: [...corrected.receipts, { id: "receipt3", accepted: "150", rejected: "0", reportId: "return2" }] })).toMatchObject({ outstanding: "0", canClose: true });
  });
});

describe("accountability invariants", () => {
  it("does not hide transaction conflicts when aggregate quantities agree", () => {
    const result = reconcileLine({ ...base, acknowledged: "500", reports: [
      { id: "a", quantity: "100", inspectionComplete: true }, { id: "b", quantity: "100", inspectionComplete: true }], receipts: [
      { id: "ra", accepted: "90", rejected: "0", reportId: "a" }, { id: "rb", accepted: "110", rejected: "0", reportId: "b" }] });
    expect(result.conflicts.map((c) => c.quantity)).toEqual(["10", "10"]);
  });
  it("supports a complete zero-receipt inspection without a zero movement", () => {
    const result = reconcileLine({ ...base, reports: [{ id: "a", quantity: "100", inspectionComplete: true }] });
    expect(result.conflicts[0].quantity).toBe("100");
    expect(result.outstanding).toBe("500");
  });
  it("preserves inconsistent claims without a negative workshop position", () => {
    const result = reconcileLine({ ...base, acknowledged: "100", reports: [{ id: "a", quantity: "600" }] });
    expect(result).toMatchObject({ outstanding: "500", workshopPositionState: "INCONSISTENT", workshopRemaining: null });
    expect(result.conflicts.map((c) => c.family)).toContain("OVER_RETURN_CLAIM");
  });
  it("blocks over-receipt and duplicated receipt roots", () => {
    expect(() => reconcileLine({ ...base, receipts: [{ id: "a", accepted: "501", rejected: "0" }] })).toThrow("exceed dispatch");
    const receipt = { id: "a", accepted: "10", rejected: "0" };
    expect(() => reconcileLine({ ...base, receipts: [receipt, receipt] })).toThrow("more than once");
  });
  it("requires matching independent records before closure", () => {
    expect(reconcileLine({ ...base, acknowledged: "500", receipts: [{ id: "a", accepted: "500", rejected: "0" }] }).canClose).toBe(false);
  });
  it("keeps missing valuation unknown and explicit zero known", () => {
    expect(reconcileLine({ ...base, unitMaterialValue: null }).outstandingValue).toBeNull();
    expect(reconcileLine({ ...base, unitMaterialValue: "0" }).outstandingValue).toBe("0.00");
  });
  it("uses exact KG arithmetic and rounds only final monetary output", () => {
    expect(reconcileLine({ ...base, unit: "KG", dispatched: "0.3", receipts: [{ id: "a", accepted: "0.1", rejected: "0.1" }] }).outstanding).toBe("0.1");
    expect(money(quantity("0.001", "KG"), unitValue("5"))).toBe("0.01");
  });
  it.each(["-1", "1e3", "NaN", "Infinity", "1.0001", "1000000000", "01", " 1"])("rejects invalid quantity %s", (value) => {
    expect(() => quantity(value, "KG")).toThrow();
  });
  it("requires PCS integer input and rejects excess unit-value scale", () => {
    expect(() => quantity("1.0", "PCS")).toThrow();
    expect(() => unitValue("1.00001")).toThrow();
  });
});
