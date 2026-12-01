import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

type RequestMetrics = { requestId: string; code: string; replayed: boolean; transactionAttempts: number };
const metrics = new AsyncLocalStorage<RequestMetrics>();
export const requestId = () => metrics.getStore()?.requestId ?? randomUUID();
export function recordOutcome(code: string, replayed = false) {
  const context = metrics.getStore();
  if (context) { context.code = code; context.replayed = replayed; }
}
export function recordTransactionAttempt() {
  const context = metrics.getStore(); if (context) context.transactionAttempts++;
}
export async function observeRequest(request: Request, handler: () => Promise<Response>) {
  const started = performance.now();
  const context = { requestId: randomUUID(), code: "INTERNAL_ERROR", replayed: false, transactionAttempts: 0 };
  return metrics.run(context, async () => {
    let status = 500;
    try {
      const response = await handler(); status = response.status;
      response.headers.set("X-Request-Id", context.requestId);
      return response;
    } finally {
      // Explicit allowlist: never serialize URLs, headers, input, provider errors,
      // cookies, bearer/link tokens, identities or business material records.
      console.info(JSON.stringify({ event: "http_request", requestId: context.requestId, method: request.method, status, code: context.code, durationMs: Math.round(performance.now() - started), replayed: context.replayed, transactionAttempts: context.transactionAttempts }));
    }
  });
}
