import { expect, it, vi } from "vitest";
import { observeRequest, recordTransactionAttempt } from "../src/infrastructure/http/observability";
import { response, errorResponse } from "../src/infrastructure/http/api";
import { AppError } from "../src/modules/platform/errors";
it("correlates sanitized logs and responses without serializing untrusted request or business content", async () => {
  const output = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const request = new Request("https://example.test/private-token?secret=DO_NOT_LOG", { headers: { Authorization: "Bearer DO_NOT_LOG" } });
    const result = await observeRequest(request, async () => { recordTransactionAttempt(); recordTransactionAttempt(); return response({ privateNote: "DO_NOT_LOG", replayed: true }); });
    const payload = await result.json(), log = JSON.parse(output.mock.calls[0][0]);
    expect(log).toMatchObject({ event: "http_request", requestId: payload.meta.requestId, status: 200, code: "OK", replayed: true, transactionAttempts: 2 });
    expect(result.headers.get("X-Request-Id")).toBe(log.requestId);
    expect(JSON.stringify(output.mock.calls)).not.toContain("DO_NOT_LOG");
    const failure = await observeRequest(request, async () => errorResponse(new AppError("RATE_LIMITED", "Slow down", 429)));
    expect(JSON.parse(output.mock.calls[1][0])).toMatchObject({ code: "RATE_LIMITED", status: 429, requestId: (await failure.json()).error.requestId });
  } finally { output.mockRestore(); }
});
