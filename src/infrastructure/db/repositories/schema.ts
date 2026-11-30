import type { Db } from "mongodb";
import { BSON } from "mongodb";
import { collectionDefinitions, SCHEMA_VERSION } from "../schema-manifest";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => `${JSON.stringify(key)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value);
}
const comparable = (v: unknown) => canonical(BSON.EJSON.serialize(v));
export async function inspectSchema(db: Db): Promise<string[]> {
  const problems: string[] = [];
  const actual = new Map((await db.listCollections({}, { nameOnly: false }).toArray()).map(c => [c.name, c]));
  for (const spec of collectionDefinitions()) {
    const collection = actual.get(spec.name);
    if (!collection) { problems.push(`${spec.name}: collection missing`); continue; }
    if (comparable(collection.options?.validator ?? {}) !== comparable(spec.validator)) problems.push(`${spec.name}: validator differs`);
    if (Object.keys(spec.validator).length && (collection.options?.validationLevel !== "strict" || collection.options?.validationAction !== "error")) problems.push(`${spec.name}: strict validation unavailable`);
    const indexes = await db.collection(spec.name).listIndexes().toArray();
    for (const expected of spec.indexes) {
      // Compound-key order is significant; preserve insertion order here.
      const match = indexes.find(i => JSON.stringify(i.key) === JSON.stringify(expected.key));
      if (!match || Boolean(match.unique) !== Boolean(expected.unique) || comparable(match.partialFilterExpression ?? null) !== comparable(expected.partialFilterExpression ?? null) || (expected.expireAfterSeconds !== undefined && match.expireAfterSeconds !== expected.expireAfterSeconds)) problems.push(`${spec.name}: required index missing or different`);
    }
  }
  if (!await db.collection("platform_schema").findOne({ version: SCHEMA_VERSION })) problems.push("schema version marker missing");
  return problems;
}
