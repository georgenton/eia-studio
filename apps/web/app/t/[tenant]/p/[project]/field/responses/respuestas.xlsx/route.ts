import { DomainError } from "@eia/domain";
import { NextResponse } from "next/server";

import { parseResponseFilters } from "@/lib/field-response-filters";
import { respondWithResponsesExport } from "@/lib/response-download";
import { resolveSurfaceAccess } from "@/lib/surface-access";

export const dynamic = "force-dynamic";

/** The filtered set — every survey the filter matches, not the page on screen (ADR-059 §9). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string; project: string }> },
) {
  const { tenant, project } = await params;
  const access = await resolveSurfaceAccess(tenant, project, "field");
  if (access.kind !== "ok") return new NextResponse("Not found", { status: 404 });

  const parsed = parseResponseFilters(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  );
  try {
    return await respondWithResponsesExport(
      access.ctx,
      tenant,
      project,
      parsed.filters,
      parsed.description,
      parsed.fields,
      "xlsx",
    );
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse("Not found", { status: 404 });
    throw error;
  }
}
