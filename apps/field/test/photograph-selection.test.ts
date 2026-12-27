import { describe, expect, it, vi } from "vitest";

import type { CapturedImage } from "../src/core/captured-image";
import { detectImageFormat, UnsupportedImageFormat } from "../src/core/image-format";
import {
  preparePhotographSelection,
  type PhotographSelection,
} from "../src/core/photograph-selection";

const URI = "file:///picker/labelled-as-a-photo.jpg";
const selected: PhotographSelection = { canceled: false, assets: [{ uri: URI }] };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = new TextEncoder().encode("%PDF-1.7");
const SHA = "1".repeat(64);

/** Same format detector as readCapturedImage; no native picker or file system in this test. */
function reader(bytes: Uint8Array) {
  return vi.fn(async (_uri: string): Promise<CapturedImage> => {
    const format = detectImageFormat(bytes);
    if (format === null) throw new UnsupportedImageFormat();
    return { ...format, sizeBytes: bytes.byteLength, sha256: SHA };
  });
}

describe("a photograph chosen for an assigned parcel", () => {
  it.each([
    { canceled: true, assets: null },
    { canceled: true, assets: [{ uri: URI }] },
    { canceled: false, assets: [] },
    { canceled: false, assets: null },
  ])("cancellation or no selection reads no file: %j", async (selection) => {
    const read = reader(JPEG);
    expect(await preparePhotographSelection(selection, "gallery", read)).toEqual({
      kind: "cancelled",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    [JPEG, "image/jpeg"],
    [PNG, "image/png"],
  ] as const)("uses the bytes and keeps the gallery origin: %s", async (bytes, mimeType) => {
    const read = reader(bytes);
    const result = await preparePhotographSelection(selected, "gallery", read);
    expect(result).toEqual({
      kind: "ready",
      media: {
        sourceUri: URI,
        mimeType,
        sizeBytes: bytes.byteLength,
        sha256: SHA,
        source: "gallery",
        locationIntent: "will_not_ask",
      },
    });
    expect(read).toHaveBeenCalledExactlyOnceWith(URI);
    // In particular, a .jpg URI whose bytes are PNG is not relabelled as JPEG.
  });

  it("does not trust a reported JPEG type over a PDF file", async () => {
    const forgedPickerResult = {
      canceled: false,
      assets: [{ uri: URI, mimeType: "image/jpeg", exif: { GPSLatitude: 0 } }],
    };
    expect(await preparePhotographSelection(forgedPickerResult, "gallery", reader(PDF))).toEqual({
      kind: "unsupported",
    });
  });

  it("rejects a PDF from either entry point, leaving PDF support to the sketch", async () => {
    for (const source of ["camera", "gallery"] as const) {
      expect(await preparePhotographSelection(selected, source, reader(PDF))).toEqual({
        kind: "unsupported",
      });
    }
  });

  it.each([
    new Uint8Array([]),
    new TextEncoder().encode("RIFF....WEBP"),
    new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]),
  ])("refuses unsupported bytes instead of silently labelling them JPEG: %s", async (bytes) => {
    expect(await preparePhotographSelection(selected, "gallery", reader(bytes))).toEqual({
      kind: "unsupported",
    });
  });

  it("leaves a file read failure without a media input to persist", async () => {
    const read = vi.fn(async (): Promise<CapturedImage> => {
      throw new Error("picker cache is unavailable");
    });
    expect(await preparePhotographSelection(selected, "gallery", read)).toEqual({
      kind: "unsupported",
    });
  });

  it("camera keeps the persist-then-locate path and its own origin", async () => {
    const result = await preparePhotographSelection(selected, "camera", reader(JPEG));
    expect(result).toMatchObject({
      kind: "ready",
      media: { source: "camera", locationIntent: "will_ask" },
    });
  });

  it("does not take location or capture time from a gallery asset's metadata", async () => {
    const withMetadata = {
      canceled: false,
      assets: [{ uri: URI, exif: { GPSLatitude: -1, GPSLongitude: -79, DateTime: "old" } }],
    };
    const result = await preparePhotographSelection(withMetadata, "gallery", reader(JPEG));
    expect(result.kind).toBe("ready");
    if (result.kind !== "ready") throw new Error("a supported image must be prepared");
    expect(result.media.locationIntent).toBe("will_not_ask");
    expect(result.media).not.toHaveProperty("location");
    expect(result.media).not.toHaveProperty("latitude");
    expect(result.media).not.toHaveProperty("longitude");
    expect(result.media).not.toHaveProperty("capturedAt");
  });
});
