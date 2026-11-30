import { workshopActor, platform } from "@/infrastructure/auth";
import { challanDetail, portalDetail } from "@/modules/platform/queries";
import { businessToday } from "@/modules/platform/validation";
import { Portal } from "@/components/portal";
import { AppError } from "@/modules/platform/errors";
import { ZodError } from "zod";
export const dynamic = "force-dynamic";
export default async function WorkshopPortal({ params }: { params: Promise<{ grantId: string }> }) {
  const { grantId } = await params;
  let detail;
  try {
    const actor = await workshopActor(grantId);
    detail = await (await platform()).read(actor, async repo => portalDetail(await challanDetail(repo, actor.challanId), (await repo.one("workshop_access_grants", { _id: actor.grantId }))!.allowedOps));
  } catch (error) {
    if (!(error instanceof ZodError || error instanceof AppError && [401, 403, 404].includes(error.status))) throw error;
    return <main id="main" className="portal"><section className="panel"><h1>Workshop access unavailable</h1><p>This link or session may have expired or been revoked. Ask the manufacturer to share a new link.</p></section></main>;
  }
  return <main id="main" className="portal"><Portal detail={detail} grantId={grantId} today={businessToday()} /></main>;
}
