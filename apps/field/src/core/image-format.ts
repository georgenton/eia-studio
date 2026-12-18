/**
 * What a photograph actually **is**, read from its own first bytes.
 *
 * ## The defect this replaces
 *
 * `screens/assignment.tsx` declared the type as
 * `asset.mimeType === "image/png" ? "image/png" : "image/jpeg"`, and the same collapse chose the
 * file extension. Anything that was not PNG was therefore uploaded, stored and declared as JPEG:
 * a HEIC from an iPhone, a WEBP from a device whose camera pipeline produces one, or a photograph
 * whose `mimeType` the picker simply did not report. The server verifies the first bytes against
 * the declared format (ADR-031 §7a), so the upload is refused — correctly — and the technician
 * reads *el proveedor rechazó la carga* about a photograph they watched themselves take.
 *
 * Worse than the refusal is the case where it does not refuse. A format whose signature happens to
 * pass, stored under a type it is not, is a file the study holds and cannot open, labelled by this
 * product rather than by the camera.
 *
 * ## The rule
 *
 * **Detect honestly or refuse. Never relabel.** The signature decides the type and the extension
 * — not the picker's claim, not the file name — and a format outside the allowlist is `null`,
 * which the caller turns into a sentence the technician can act on. Two formats, which is what
 * the server's namespace allowlist accepts; a third would have to be accepted there first.
 *
 * Nothing is re-encoded to make a file acceptable. A device that silently converted a photograph
 * would be producing something the technician did not take (ADR-032, SECURITY.md §10e.1).
 *
 * ## El tercer formato
 *
 * El 17 de diciembre de 2026 entró `application/pdf`, y sólo por el croquis del apartado 3.4: el
 * que ya existe en muchos predios es el plano que levantó un topógrafo, y pedir que lo fotografíen
 * sería pedir una copia peor de algo que ya está bien. Se acepta aquí porque el servidor lo acepta
 * en este espacio de nombres (`FIELD_MEDIA_FORMATS`), que es el orden correcto: primero allí.
 *
 * Un PDF **no es una fotografía**, y nada en este archivo dice que lo sea. Quien lo adjunta lo
 * declara con `source: "file"`, y la base del servidor impone que un archivo así no lleve posición.
 */
export interface ImageFormat {
  readonly mimeType: "image/jpeg" | "image/png" | "application/pdf";
  /** Including the dot, so a caller cannot forget it. */
  readonly extension: ".jpg" | ".png" | ".pdf";
}

/** JPEG: `FF D8 FF`. Every JPEG begins with SOI followed by a marker. */
const JPEG = [0xff, 0xd8, 0xff];

/** PNG: the eight-byte signature, including the CRLF/LF pair that detects text-mode transfers. */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** PDF: `%PDF-`. Los cinco bytes con que empieza todo PDF. */
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

/** The shortest header that can decide: PNG's signature is eight bytes. */
export const IMAGE_HEADER_BYTES = 16;

function startsWith(bytes: Uint8Array, signature: ReadonlyArray<number>): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * The format these bytes are, or `null` for anything this product does not accept.
 *
 * Pure, and tested against both signatures, a HEIC header, a WEBP header, an empty buffer and a
 * truncated PNG — because "refuses what it cannot name" is the property, not "recognises JPEG".
 */
export function detectImageFormat(bytes: Uint8Array): ImageFormat | null {
  if (startsWith(bytes, JPEG)) return { mimeType: "image/jpeg", extension: ".jpg" };
  if (startsWith(bytes, PNG)) return { mimeType: "image/png", extension: ".png" };
  if (startsWith(bytes, PDF)) return { mimeType: "application/pdf", extension: ".pdf" };
  return null;
}

/**
 * The lowercase hexadecimal of a digest, which is the only form the wire accepts.
 *
 * Here rather than beside the platform call so it can be tested without one, and so the `sha256`
 * a command carries cannot differ in case from the one the server computed.
 */
export function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** A refusal with a reason, so a caller cannot mistake "not an image we accept" for a crash. */
export class UnsupportedImageFormat extends Error {
  constructor() {
    super("unsupported_image_format");
    this.name = "UnsupportedImageFormat";
  }
}
