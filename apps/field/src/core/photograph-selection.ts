import type { CapturedImage } from "./captured-image";

export type PhotographSource = "camera" | "gallery";

/** The part of a native picker result this flow needs; no reported MIME or EXIF is trusted. */
export interface PhotographSelection {
  readonly canceled: boolean;
  readonly assets: ReadonlyArray<{ readonly uri: string }> | null;
}

export type PreparedPhotograph =
  | { readonly kind: "cancelled" }
  | { readonly kind: "unsupported" }
  | {
      readonly kind: "ready";
      readonly media: {
        readonly sourceUri: string;
        readonly mimeType: "image/jpeg" | "image/png";
        readonly sizeBytes: number;
        readonly sha256: string;
        readonly source: PhotographSource;
        readonly locationIntent: "will_ask" | "will_not_ask";
      };
    };

/**
 * Prepare ordinary parcel evidence from the file's bytes, before anything is persisted.
 *
 * The shared reader also accepts PDFs for the sketch. This entry point accepts photographs only.
 * A gallery image is material attached now, not evidence of the phone's current position: the
 * resulting input creates a `not_attempted` row with null coordinates in `captureMedia`.
 */
export async function preparePhotographSelection(
  selection: PhotographSelection,
  source: PhotographSource,
  readImage: (uri: string) => Promise<CapturedImage>,
): Promise<PreparedPhotograph> {
  const asset = selection.assets?.[0];
  if (selection.canceled || asset === undefined) return { kind: "cancelled" };

  let image: CapturedImage;
  try {
    image = await readImage(asset.uri);
  } catch {
    return { kind: "unsupported" };
  }
  if (image.mimeType !== "image/jpeg" && image.mimeType !== "image/png") {
    return { kind: "unsupported" };
  }

  return {
    kind: "ready",
    media: {
      sourceUri: asset.uri,
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
      sha256: image.sha256,
      source,
      locationIntent: source === "camera" ? "will_ask" : "will_not_ask",
    },
  };
}
