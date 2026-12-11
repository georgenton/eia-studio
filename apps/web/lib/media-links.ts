/**
 * The address of one field photograph, built in one place.
 *
 * There is a single download handler at `/t/:tenant/p/:project/media/:mediaId` (ADR-034), and it
 * asks the caller which surface it is reading from — `gis` for the Parcel Workspace, `field` for
 * *Encuestas por vincular*. Two pages composing that string by hand is two chances for one of them
 * to send the other's surface, so they both call this.
 *
 * No `server-only`: the Parcel Workspace's media tab is a client component.
 */
export type MediaCallingSurface = "gis" | "field";

export function fieldMediaHref(
  tenant: string,
  project: string,
  mediaId: string,
  from: MediaCallingSurface,
): string {
  return `/t/${encodeURIComponent(tenant)}/p/${encodeURIComponent(project)}/media/${encodeURIComponent(mediaId)}?from=${from}`;
}
