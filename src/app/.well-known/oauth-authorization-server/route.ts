import { authorizationServerMetadataHandler, metadataCorsHandler } from "@clerk/mcp-tools/next";
import { identityConfigured } from "@/infrastructure/config";
import { unavailable } from "@/infrastructure/http/unavailable";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!identityConfigured()) return unavailable();
  try { return await authorizationServerMetadataHandler()(); }
  catch { return unavailable(); }
}
export const OPTIONS = metadataCorsHandler();
