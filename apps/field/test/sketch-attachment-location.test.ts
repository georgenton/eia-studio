import type * as ReactTypes from "react";
import { isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mediaHoldReason } from "@eia/domain/mobile";

import type { PhotographLocation } from "../src/core/photograph-location";
import { insertLocalMedia, listAllMedia } from "../src/db/repo";
import type { CaptureInput } from "../src/sync/media";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

const platform = vi.hoisted(() => ({
  cameraPermission: vi.fn(),
  camera: vi.fn(),
  galleryPermission: vi.fn(),
  gallery: vi.fn(),
  document: vi.fn(),
  readImage: vi.fn(),
  capture: vi.fn(),
  location: vi.fn<() => Promise<PhotographLocation>>(),
  setState: vi.fn(),
}));

/*
 * Exercise the component's actual button handlers against SQLite. Native pickers and the React
 * host are replaced here; this does not claim a camera, permission dialog or Android installation
 * was exercised. The regression was in this component's wiring, not in attachMediaLocation.
 */
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactTypes>()),
  useCallback: (fn: unknown) => fn,
  useEffect: () => undefined,
  useState: (initial: unknown) => [initial, platform.setState],
}));
vi.mock("react-native", () => ({ View: "View" }));
vi.mock("../src/ui", () => ({ Body: "Body", Button: "Button", Label: "Label" }));
vi.mock("../src/i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: platform.cameraPermission,
  launchCameraAsync: platform.camera,
  requestMediaLibraryPermissionsAsync: platform.galleryPermission,
  launchImageLibraryAsync: platform.gallery,
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: platform.document }));
vi.mock("../src/core/captured-image", () => ({ readCapturedImage: platform.readImage }));
vi.mock("../src/core/photograph-location", () => ({ readPhotographLocation: platform.location }));
vi.mock("../src/sync/media", () => ({ captureMedia: platform.capture }));

const { SketchAttachment } = await import("../src/components/sketch-attachment");

const ASSIGNMENT = "11111111-1111-7111-8111-111111111111";
const LOCAL_ID = "22222222-2222-7222-8222-222222222222";
const VISIT = "33333333-3333-7333-8333-333333333333";
const absent = {
  latitude: null,
  longitude: null,
  accuracyM: null,
  locatedAt: null,
  mocked: null,
  source: null,
} as const;

function button(node: ReactTypes.ReactNode, label: string): (() => void) | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = button(child, label);
      if (found !== null) return found;
    }
    return null;
  }
  if (
    !isValidElement<{ children?: ReactTypes.ReactNode; label?: string; onPress?: () => void }>(node)
  ) {
    return null;
  }
  if (node.props.label === label && node.props.onPress) return node.props.onPress;
  return button(node.props.children, label);
}

describe("the croquis camera settles its own location request", () => {
  let database: LocalTestDatabase;

  beforeEach(() => {
    vi.resetAllMocks();
    database = openTestDatabase();
    platform.cameraPermission.mockResolvedValue({ granted: true });
    platform.galleryPermission.mockResolvedValue({ granted: true });
    const selection = {
      canceled: false,
      assets: [{ uri: "file:///picker/sketch", mimeType: "image/jpeg" }],
    };
    platform.camera.mockResolvedValue(selection);
    platform.gallery.mockResolvedValue(selection);
    platform.document.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///picker/sketch.pdf", mimeType: "application/pdf" }],
    });
    platform.readImage.mockImplementation(async (uri: string) => ({
      mimeType: uri.endsWith(".pdf") ? "application/pdf" : "image/jpeg",
      sizeBytes: 200,
      sha256: "a".repeat(64),
    }));
    platform.capture.mockImplementation(async (_db: unknown, input: CaptureInput) => {
      await insertLocalMedia(database.db, {
        localId: LOCAL_ID,
        assignmentLocalId: input.assignmentId,
        visitServerId: input.visitServerId,
        fileUri:
          input.mimeType === "application/pdf"
            ? "file:///documents/media/sketch.pdf"
            : "file:///documents/media/sketch.jpg",
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
        kind: input.kind,
        note: input.note,
        locationOutcome: input.locationIntent === "will_ask" ? "pending" : "not_attempted",
        locationSession: "this-test-run",
        section: input.section ?? null,
        source: input.source ?? null,
      });
      return LOCAL_ID;
    });
  });

  afterEach(() => database.close());

  async function press(label: string): Promise<void> {
    const screen = SketchAttachment({
      db: database.db,
      assignmentId: ASSIGNMENT,
      visitServerId: VISIT,
      section: "3.4 CROQUIS DEL PREDIO",
      editable: true,
      onChanged: vi.fn(),
    });
    const onPress = button(screen, label);
    expect(onPress).not.toBeNull();
    onPress!();
    await vi.waitFor(() => expect(platform.setState).toHaveBeenLastCalledWith(false));
  }

  it("keeps the photograph before asking and attaches the measured position", async () => {
    platform.location.mockImplementation(async () => {
      const [saved] = await listAllMedia(database.db);
      expect(saved?.fileUri).toBe("file:///documents/media/sketch.jpg");
      expect(saved?.locationOutcome).toBe("pending");
      return {
        outcome: "captured",
        latitude: -0.5,
        longitude: -79.6,
        accuracyM: 12,
        locatedAt: "2026-12-26T23:00:00.000Z",
        mocked: false,
        source: null,
      };
    });
    await press("mobile.sketch.camera");
    const [saved] = await listAllMedia(database.db);
    expect(platform.location).toHaveBeenCalledOnce();
    expect(saved?.locationOutcome).toBe("captured");
    expect(saved?.latitude).toBe(-0.5);
    expect(saved?.longitude).toBe(-79.6);
    expect(saved?.locationMocked).toBe(false);
    expect(saved && mediaHoldReason(saved)).not.toBe("awaiting_location");
  });

  it.each(["denied", "timed_out", "unavailable"] as const)(
    "keeps a camera sketch deliverable when the location is %s",
    async (outcome) => {
      platform.location.mockResolvedValue({ outcome, ...absent });
      await press("mobile.sketch.camera");
      const [saved] = await listAllMedia(database.db);
      expect(saved?.locationOutcome).toBe(outcome);
      expect(saved?.latitude).toBeNull();
      expect(saved?.longitude).toBeNull();
      expect(saved?.fileUri).toBe("file:///documents/media/sketch.jpg");
      expect(saved && mediaHoldReason(saved)).not.toBe("awaiting_location");
    },
  );

  it("settles a platform exception without leaving the sketch waiting for GPS", async () => {
    platform.location.mockRejectedValue(new Error("permission request interrupted"));
    await press("mobile.sketch.camera");
    const [saved] = await listAllMedia(database.db);
    expect(saved?.locationOutcome).toBe("unavailable");
    expect(saved?.latitude).toBeNull();
    expect(saved?.state).toBe("PENDING_UPLOAD");
    expect(platform.setState).toHaveBeenCalledWith("mobile.sketch.saved");
  });

  it.each(["camera", "gallery", "pdf"] as const)(
    "cancelling the %s selector creates no media row and requests no location",
    async (source) => {
      const picker =
        source === "camera"
          ? platform.camera
          : source === "gallery"
            ? platform.gallery
            : platform.document;
      picker.mockResolvedValue({ canceled: true, assets: [] });
      await press(`mobile.sketch.${source}`);
      expect(await listAllMedia(database.db)).toEqual([]);
      expect(platform.capture).not.toHaveBeenCalled();
      expect(platform.location).not.toHaveBeenCalled();
    },
  );

  it.each(["gallery", "pdf"] as const)(
    "does not attach today's GPS to a %s file",
    async (source) => {
      await press(`mobile.sketch.${source}`);
      const [saved] = await listAllMedia(database.db);
      expect(platform.location).not.toHaveBeenCalled();
      expect(saved?.locationOutcome).toBe("not_attempted");
      expect(saved?.latitude).toBeNull();
      expect(saved?.source).toBe(source === "pdf" ? "file" : "gallery");
    },
  );
});
