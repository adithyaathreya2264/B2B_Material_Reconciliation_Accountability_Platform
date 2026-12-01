import { z } from "zod";
import { date, text } from "./validation";
import { AppError } from "./errors";
export const WORKSHOP_SESSION_SECONDS = 8 * 3600;
export const WORKSHOP_MAX_LINK_SECONDS = 30 * 86400;
export function normalizeReference(reference: string) {
  text(64).parse(reference);
  const referenceNumber = reference.normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();
  if (/[\x00-\x1f\x7f]/.test(reference) || referenceNumber.length > 64) throw new AppError("VALIDATION_FAILED", "Reference contains unsupported characters or exceeds 64 normalized characters.", 422);
  return referenceNumber;
}
export function numbering(reference: string, challanDate: string) {
  date.parse(challanDate);
  const referenceNumber = normalizeReference(reference);
  const year = Number(challanDate.slice(0, 4)) - (Number(challanDate.slice(5, 7)) < 4 ? 1 : 0);
  return { referenceNumber, fiscalYear: `${year}-${year + 1}` };
}
export const actorInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("MCP"), userId: z.uuid(), membershipId: z.uuid(), orgId: z.uuid(), grantId: z.uuid(), issuer: z.url().max(2048), subject: text(200), resource: z.url().max(2048), clientId: text(2048), authorizationGeneration: text(200) }).strict(),
  z.object({ kind: z.literal("MANUFACTURER"), userId: z.uuid(), membershipId: z.uuid(), orgId: z.uuid() }).strict(),
  z.object({ kind: z.literal("WORKSHOP"), grantId: z.uuid(), orgId: z.uuid(), challanId: z.uuid(), workshopId: z.uuid() }).strict(),
]);
