import type { Db, ClientSession } from "mongodb";
import { appendOnlyRepository } from "../src/infrastructure/db/repositories/tenant";
import { repository, type Repository } from "../src/infrastructure/db/repositories/platform";
// Compile-only contracts. This exported function is never called.
export function repositoryContracts(repo: Repository, db: Db, session: ClientSession) {
  // @ts-expect-error History does not belong to the mutable collection vocabulary.
  void repo.set("audit_events", "id", {});
  // @ts-expect-error A tenant context is mandatory.
  void repository(db, {}, session);
  const history = appendOnlyRepository(db, "audit_events", { orgId: "790908bc-a35f-4cd6-9372-9cd20af8ead1" });
  // @ts-expect-error History has no update interface.
  void history.update({});
  // @ts-expect-error History has no deletion interface.
  void history.delete({});
}
