import type { Db, Document } from "mongodb";
import { SCHEMA_VERSION, collectionDefinitions } from "../../src/infrastructure/db/schema-manifest";
export { SCHEMA_VERSION } from "../../src/infrastructure/db/schema-manifest";

export async function installSchema(db: Db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name));
  for (const spec of collectionDefinitions()) {
    if (existing.has(spec.name)) await db.command({ collMod: spec.name, validator: spec.validator, validationLevel: "strict", validationAction: "error" });
    else await db.createCollection(spec.name, { validator: spec.validator, validationLevel: "strict", validationAction: "error" });
    if (spec.indexes.length) await db.collection(spec.name).createIndexes(spec.indexes);
  }
  await db.collection("platform_schema").updateOne({ _id: SCHEMA_VERSION } as Document, { $set: { installedAt: new Date(), version: SCHEMA_VERSION } }, { upsert: true });
}
