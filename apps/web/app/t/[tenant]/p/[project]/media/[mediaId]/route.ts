import { issueFieldMediaDownload } from "@eia/application";
import { DomainError, FeatureDisabled, NotFound, PermissionDenied } from "@eia/domain";
import { NextResponse } from "next/server";

import { getDb } from "@/lib/db";
import { getStorage } from "@/lib/storage";
import { resolveSurfaceAccess } from "@/lib/surface-access";

export const dynamic = "force-dynamic";

/**
 * The surfaces a photograph is opened from, and nothing else.
 *
 * `from` says which page the reader is on, and it is checked against this map rather than passed
 * through to `surfaceForSegment`: that function resolves `""` to the Command Center, so an absent
 * or invented value would silently fall back to a *weaker* surface than either caller's.
 *
 * It cannot widen anything. Whatever it names, `issueFieldMediaDownload` still requires
 * `field.surveys` and still reads the row inside the caller's own RLS transaction, so a reader who
 * edits it only adds a second capability they must also hold.
 */
const CALLING_SURFACES = {
  /** The Parcel Workspace's media tab: a photograph of a visit. */
  gis: "gis",
  /** *Encuestas por vincular*: a photograph of an interview that has no destination yet. */
  field: "field",
} as const;

/**
 * `GET …/p/:project/media/:mediaId?from=gis|field` — open one field photograph.
 *
 * A download is a navigation (ADR-034): a route and a 303, rather than a server action that hands
 * the signed URL to the page. The link is a bearer credential for five minutes, and redirecting
 * means the browser follows it once instead of the document holding it.
 *
 * ## Why this route is at the project level
 *
 * It used to live under `/parcels/:parcelCode/media/:mediaId`, where the parcel code resolved
 * nothing — it was the page the reader came from. A photograph of an interview with no destination
 * has no parcel at all, so that path could only have been reached with a placeholder standing in
 * for absent data, and a second route calling the same use-case would be a second place for the
 * authorization to drift. The handler moved up instead, and both pages link to it.
 *
 * Everything that decides is still underneath. `issueFieldMediaDownload` requires `field.surveys`,
 * reads the row **inside the caller's own RLS transaction** — so the row-level policy of
 * SECURITY.md §10b applies, and a technician reaches their own photograph through it rather than
 * through a permission — and audits the issuance. It is unchanged by this move. Every refusal is
 * the same 404 somebody following a link to a photograph that does not exist receives.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string; project: string; mediaId: string }> },
) {
  const { tenant, project, mediaId } = await params;
  const from = new URL(request.url).searchParams.get("from") ?? "";
  const surface = Object.hasOwn(CALLING_SURFACES, from)
    ? CALLING_SURFACES[from as keyof typeof CALLING_SURFACES]
    : null;
  // Before any context is built, so an invented value never reaches the database.
  if (!surface) return new NextResponse(null, { status: 404 });

  const access = await resolveSurfaceAccess(tenant, project, surface);
  if (access.kind === "unauthenticated") {
    /*
     * A **relative** Location, which RFC 7231 §7.1.2 permits and every browser resolves against
     * the address it asked for. `new URL("/sign-in", request.url)` resolved against the container's
     * own bind address and sent people to `https://0.0.0.0:3000/sign-in` — observed on staging on
     * 19 November 2026. Behind a proxy the process does not know its public origin, and guessing it
     * from a forwarded header would be trusting a header to build a redirect.
     */
    return new NextResponse(null, { status: 303, headers: { location: "/sign-in" } });
  }
  if (access.kind !== "ok") return new NextResponse(null, { status: 404 });

  const storage = getStorage();
  // Not configured is not "missing": the photograph exists and this deployment cannot reach it
  // (ADR-031 §5). 503 says try later; 404 would say it is not there.
  if (!storage) return new NextResponse(null, { status: 503 });

  try {
    const link = await issueFieldMediaDownload(getDb(), access.ctx, storage, mediaId);
    return NextResponse.redirect(link.url, {
      status: 303,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof NotFound || error instanceof FeatureDisabled) {
      return new NextResponse(null, { status: 404 });
    }
    // A denial is a 404 too: a distinguishable answer would confirm the photograph exists, which
    // is what somebody editing identifiers wants to learn.
    if (error instanceof PermissionDenied) return new NextResponse(null, { status: 404 });
    if (error instanceof DomainError) return new NextResponse(null, { status: 404 });
    throw error;
  }
}
