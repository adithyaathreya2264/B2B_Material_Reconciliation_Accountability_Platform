import { createHmac, timingSafeEqual } from "node:crypto";
import { ZodError } from "zod";
import { AppError } from "@/modules/platform/errors";
import { DomainError } from "@/modules/materials/domain/decimal";
import { ConfigurationError } from "../config";
import { id } from "@/modules/platform/validation";
import { MongoError } from "mongodb";
import { requestId as correlatedRequestId, recordOutcome } from "./observability";

export function response(data: unknown, status = 200, meta: Record<string, unknown> = {}) {
  recordOutcome("OK", Boolean(data && typeof data === "object" && "replayed" in data && data.replayed));
  return Response.json({ data, meta: { requestId: correlatedRequestId(), asOf: new Date().toISOString(), ...meta } }, { status, headers: { "Cache-Control": "no-store" } });
}
export function errorResponse(error: unknown) {
  const requestId = correlatedRequestId();
  let code = "INTERNAL_ERROR", message = "Unable to process this request.", status = 500;
  if (error instanceof AppError) ({ code, message, status } = error);
  else if (error instanceof ZodError) { code = "VALIDATION_FAILED"; message = "Please check the supplied fields and try again."; status = 422; }
  else if (error instanceof SyntaxError) { code = "INVALID_REQUEST"; message = "The JSON request body is malformed."; status = 400; }
  else if (error instanceof DomainError) {
    const codes: Record<string, string> = { OVER_RETURN: "INSUFFICIENT_OUTSTANDING", VALIDATION_ERROR: "INVALID_QUANTITY", UNIT_MISMATCH: "INVALID_UNIT", ALLOCATION_CONFLICT: "INVALID_ALLOCATION", CONFLICT: "CORRECTION_CONFLICT" };
    code = codes[error.code] ?? error.code; message = error.message; status = error.code === "OVER_RETURN" || error.code === "CONFLICT" ? 409 : 422;
  }
  else if (error instanceof ConfigurationError) { code = "SERVICE_UNAVAILABLE"; message = "Database setup is incomplete. Check the local setup guide."; status = 503; }
  else if (error && typeof error === "object" && "code" in error && error.code === 11000) { code = "DUPLICATE_CHALLAN_REFERENCE"; message = "A unique record with these details already exists. Refresh and review the reference."; status = 409; }
  else if (error instanceof MongoError && (error.hasErrorLabel("TransientTransactionError") || error.hasErrorLabel("UnknownTransactionCommitResult"))) { code = "TRANSIENT_CONFLICT"; message = "The database is busy. Retry with the same operation key."; status = 503; }
  const issues = error instanceof ZodError ? error.issues.slice(0, 50).map(issue => ({ path: issue.path.map(String).join("."), message: issue.code === "custom" ? issue.message : "Check this field's format, length and required value." })) : undefined;
  recordOutcome(code);
  return Response.json({ error: { code, message, requestId, ...(issues ? { issues } : {}) } }, { status, headers: { "Cache-Control": "no-store", ...(status === 429 || status === 503 ? { "Retry-After": "60" } : {}) } });
}
export async function body(request: Request): Promise<unknown> {
  if (request.headers.get("origin") !== process.env.NEXT_PUBLIC_APP_URL) throw new AppError("ACCESS_DENIED", "This request must originate from the application.", 403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) throw new AppError("INVALID_REQUEST", "Use a JSON request body.", 400);
  return JSON.parse(await boundedBody(request));
}
export async function boundedBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new AppError("INVALID_REQUEST", "A request body is required.", 400);
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const next = await reader.read(); if (next.done) break;
    size += next.value.byteLength;
    if (size > 262144) { await reader.cancel(); throw new AppError("INVALID_REQUEST", "Request body is too large.", 413); }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
export function operationId(request: Request): string {
  const parsed = id.safeParse(request.headers.get("Idempotency-Key"));
  if (!parsed.success) throw new AppError("INVALID_REQUEST", "Supply a UUID Idempotency-Key header.", 400);
  return parsed.data;
}
export function databasePagination(request: Request, scope: string) {
  const url = new URL(request.url);
  const rawLimit = url.searchParams.get("limit") ?? "25";
  const limit = Number(rawLimit);
  if (!/^[1-9]\d{0,2}$/.test(rawLimit) || limit > 100) throw new AppError("INVALID_REQUEST", "List limit must be between 1 and 100.", 400);
  const secret = process.env.WORKSHOP_SESSION_SECRET;
  if (!secret) throw new ConfigurationError();
  const filters = [...url.searchParams].filter(([k]) => k !== "cursor" && k !== "limit").sort().map(([k, v]) => `${k}=${v}`).join("&");
  const sign = (s: string) => createHmac("sha256", secret).update(scope + ":" + url.pathname + ":" + filters + ":" + s).digest("base64url");
  let after = "";
  const cursor = url.searchParams.get("cursor");
  if (cursor) {
    try {
      const parts = cursor.split(".");
      if (parts.length !== 2 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error();
      const [encoded, signature] = parts;
      const a = Buffer.from(signature), b = Buffer.from(sign(encoded));
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error();
      after = Buffer.from(encoded, "base64url").toString("utf8");
    } catch { throw new AppError("INVALID_REQUEST", "This list cursor is invalid or belongs to another query.", 400); }
  }
  return { after, limit, finish<T>(rows: T[], key: (row: T) => string) {
    const data = rows.slice(0, limit), hasMore = rows.length > limit;
    const encoded = hasMore ? Buffer.from(key(data.at(-1)!)).toString("base64url") : null;
    return response(data, 200, { nextCursor: encoded ? `${encoded}.${sign(encoded)}` : null, hasMore });
  } };
}
export function paginated<T>(rows: T[], request: Request, scope: string, key: (row: T) => string) {
  const plan = databasePagination(request, scope);
  return plan.finish(rows.filter(r => key(r) > plan.after).sort((a, b) => key(a).localeCompare(key(b))), key);
}
