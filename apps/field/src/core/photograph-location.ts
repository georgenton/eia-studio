import * as Location from "expo-location";

/** Bounded, because `getCurrentPositionAsync` has no timeout of its own. */
const LOCATION_TIMEOUT_MS = 12_000;

export interface PhotographLocation {
  readonly outcome: "captured" | "denied" | "unavailable" | "timed_out";
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly accuracyM: number | null;
  readonly locatedAt: string | null;
  readonly mocked: boolean | null;
  readonly source: string | null;
}

/**
 * Where the photograph was taken, bounded, with every outcome a recorded fact.
 *
 * Moved out of `screens/assignment.tsx` so the loose-capture screen reads a position the **same**
 * way rather than a second way. One copy, because the thing it is careful about is easy to be
 * careless about twice.
 *
 * Nothing stands in for a position that was not obtained. No `0,0`, no parcel centroid, no last
 * known fix: those are three ways of writing a coordinate nobody measured into a study's evidence
 * (ADR-032). `mocked` is read from the platform and never inferred — Android sets it on a position
 * from a mock provider, which is every position an emulator reports, and a simulated point
 * presented as a measurement is the one thing this metadata exists to prevent.
 *
 * The position is the **technician's own** at the moment of the photograph, never a household's
 * address (SECURITY.md §10b).
 */
export async function readPhotographLocation(): Promise<PhotographLocation> {
  const absent = {
    latitude: null,
    longitude: null,
    accuracyM: null,
    locatedAt: null,
    mocked: null,
    source: null,
  } as const;

  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return { outcome: "denied", ...absent };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), LOCATION_TIMEOUT_MS);
      }),
    ]);
    if (position === "timeout") return { outcome: "timed_out", ...absent };
    return {
      outcome: "captured",
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracyM: position.coords.accuracy ?? null,
      // The platform's own timestamp for the fix, not the clock at the moment we read it.
      locatedAt: new Date(position.timestamp).toISOString(),
      mocked: typeof position.mocked === "boolean" ? position.mocked : null,
      source: permission.android?.accuracy === "coarse" ? "coarse" : null,
    };
  } catch {
    return { outcome: "unavailable", ...absent };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
