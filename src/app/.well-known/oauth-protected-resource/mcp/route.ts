import { metadataCorsHandler, protectedResourceMetadataHandler } from "@clerk/mcp-tools/next";
import { mcpOptions } from "@/infrastructure/mcp/options";
import { unavailable } from "@/infrastructure/http/unavailable";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try { return await protectedResourceMetadataHandler(mcpOptions())(request); }
  catch { return unavailable(); }
}
export const OPTIONS = metadataCorsHandler();
