import { CryptoDigestAlgorithm, digest } from "expo-crypto";

import { detectImageFormat, toHex, UnsupportedImageFormat, type ImageFormat } from "./image-format";

/**
 * Read a photograph the camera just produced: what it is, how big it is, and its digest.
 *
 * ## One read, three answers
 *
 * The bytes are read once and all three facts come out of that read. The alternative — ask the
 * platform for the size, ask the picker for the type, hash separately — is three answers that can
 * disagree, and the one that disagreed is the type: `asset.mimeType` is what a picker *reports*,
 * and the server checks what the file *is* (ADR-031 §7a).
 *
 * The whole file is held in memory for the length of this call, and that is a deliberate, bounded
 * trade. A photograph from a handset camera is a few megabytes; the PUT already streams the same
 * bytes off disk, so this is one extra copy with a lifetime of milliseconds, in exchange for a
 * digest the server can match and a type nobody guessed. A base64 **string** would be three times
 * the size and is what `putFileToProvider` avoids for the upload itself.
 *
 * `expo-file-system`'s `File` is imported dynamically for the same reason the rest of this
 * application does it: the module touches native code and must not be evaluated by the test
 * process, which has no device under it.
 */
export interface CapturedImage extends ImageFormat {
  readonly sizeBytes: number;
  readonly sha256: string;
}

export async function readCapturedImage(fileUri: string): Promise<CapturedImage> {
  const { File } = await import("expo-file-system");
  const bytes = new Uint8Array(await new File(fileUri).arrayBuffer());
  const format = detectImageFormat(bytes);
  // Refused, not relabelled. The caller turns this into a sentence; nothing is stored, nothing is
  // re-encoded, and the technician is told to take it again rather than told it worked.
  if (format === null) throw new UnsupportedImageFormat();
  const sha256 = toHex(await digest(CryptoDigestAlgorithm.SHA256, bytes));
  return { ...format, sizeBytes: bytes.byteLength, sha256 };
}
