import type { createMcpHandler } from "mcp-handler";
import type { ServerContext } from "@modelcontextprotocol/server";
import { businessToolSchemas, executeBusinessTool, type BusinessTool } from "./business";
import { requireMcpActor } from "./authorization";
import { platform } from "../auth";
import { errorResponse } from "../http/api";
type Server = Parameters<Parameters<typeof createMcpHandler>[0]>[0];
const descriptions: Record<BusinessTool, string> = {
  list_workshops: "Find your registered workshops and their IDs. Returns a bounded page of current authorized records.",
  create_challan_draft: "Persist structured delivery-challan data as an editable unconfirmed draft. Leave uncertain fields unset. Obtain workshop IDs from list_workshops. Reuse one operationId UUID for retries. Return the app link for human review and confirmation.",
  get_challan_details: "Read a challan and its current physical and independently reported positions. Unknown acknowledgement/value is not zero. No confirmed mutation is available through this tool.",
  list_outstanding_materials: "Read confirmed physical outstanding material by workshop, material and unit, with separate workshop statements and current app links.",
  list_discrepancies: "Read independent transaction discrepancies and investigation states. Pending receipt differs from disputed shortage; explained differences are not automatically reconciled. Values can overlap and must not be added together.",
  list_upcoming_deadlines: "Read separate operational and statutory monitoring assessments, their basis, policy version, remaining days and retained lateness. Missing or unsupported evidence requires review.",
};
export function registerBusinessTools(server: Server) {
  for (const name of Object.keys(businessToolSchemas) as BusinessTool[]) server.registerTool(name, { description: descriptions[name], inputSchema: businessToolSchemas[name], annotations: { readOnlyHint: name !== "create_challan_draft", destructiveHint: false, idempotentHint: true, openWorldHint: false } }, async (input: unknown, context: ServerContext) => {
    try {
      const actor = await requireMcpActor(context.http?.authInfo);
      return await executeBusinessTool(await platform(), actor, name, input);
    }
    catch (error) { return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(await errorResponse(error).json()) }] }; }
  });
}
