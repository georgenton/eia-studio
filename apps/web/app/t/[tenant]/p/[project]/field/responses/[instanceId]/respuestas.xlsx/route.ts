import { DomainError } from "@eia/domain";
import { NextResponse } from "next/server";

import { respondWithResponsesExport } from "@/lib/response-download";
import { resolveSurfaceAccess } from "@/lib/surface-access";

export const dynamic = "force-dynamic";

/**
 * One survey's questions **and values**.
 *
 * It is the same export as the set, narrowed to one instance by `instanceId`, so the sheets, the
 * columns and the three answer states are identical: a reader who compares one download with the
 * other is comparing the same thing.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenant: string; project: string; instanceId: string }> },
) {
  const { tenant, project, instanceId } = await params;
  const access = await resolveSurfaceAccess(tenant, project, "field");
  if (access.kind !== "ok") return new NextResponse("Not found", { status: 404 });

  try {
    return await respondWithResponsesExport(
      access.ctx,
      tenant,
      project,
      { instanceId, includeDrafts: true },
      `encuesta=${instanceId}`,
      ["instance"],
      "xlsx",
    );
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse("Not found", { status: 404 });
    throw error;
  }
}
