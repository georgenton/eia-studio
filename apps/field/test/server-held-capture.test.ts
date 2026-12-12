import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CAPTURE_REFUSAL_COPY, mayPhotograph, mayStartCapture } from "../src/core/capture-guard";
import { LOOSE_CATALOGUES } from "../src/core/loose-copy";
import { groupByParcel } from "../src/core/parcel-cards";
import { shortSheetLabel } from "../src/core/sheet-title";
import {
  applyAssignments,
  listAssignments,
  readAnswerEntries,
  saveAnswer,
  upsertSurvey,
} from "../src/db/repo";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * **A response the server already holds is not work this phone may start again.**
 *
 * The audited defect, in the owner's own terms: coordination assigns predio 1 and somebody fills
 * in one of its three sheets from the web. A technician's phone — a clean installation, or any
 * device that never captured that sheet — showed *Sin iniciar* on all three and offered *Iniciar*
 * on all three, because the only fact the screen read was `localSurveyId !== null`.
 *
 * The server has always sent what it holds, and says why in its own words:
 * *«a technician who reinstalls the app, or who syncs from a second device, must not start a
 * second visit or a second response for work the server already holds»*
 * (`packages/application/src/field/field-pack.ts`).
 */

const CAMPAIGN = randomUUID();
const VERSION = randomUUID();

const facts = (over: Partial<Parameters<typeof mayStartCapture>[0]> = {}) => ({
  serverStatus: "PENDING",
  instanceId: null,
  instanceStatus: null,
  revokedAt: null,
  localSurveyId: null,
  ...over,
});

describe("whether a new capture may begin", () => {
  it("allows the ordinary case: assigned, nothing captured anywhere", () => {
    expect(mayStartCapture(facts())).toEqual({ kind: "allowed" });
    expect(mayPhotograph(facts())).toEqual({ kind: "allowed" });
  });

  it("refuses a response the server holds as submitted", () => {
    const decision = mayStartCapture(
      facts({ serverStatus: "COMPLETED", instanceId: randomUUID(), instanceStatus: "SUBMITTED" }),
    );
    expect(decision).toEqual({ kind: "refused", reason: "already_submitted" });
    // And the camera with it: a photograph is evidence of a visit (ADR-032).
    expect(mayPhotograph(facts({ instanceStatus: "SUBMITTED" })).kind).toBe("refused");
  });

  it("refuses a capture begun on another device", () => {
    expect(
      mayStartCapture(facts({ instanceId: randomUUID(), instanceStatus: "IN_PROGRESS" })),
    ).toEqual({ kind: "refused", reason: "captured_elsewhere" });
  });

  it("refuses anything new under a withdrawn assignment", () => {
    expect(mayStartCapture(facts({ revokedAt: "2026-12-11T00:00:00.000Z" })).kind).toBe("refused");
    // Even one the server also considers finished: the reason a person needs is the withdrawal.
    expect(
      mayStartCapture(
        facts({ revokedAt: "2026-12-11T00:00:00.000Z", instanceStatus: "SUBMITTED" }),
      ),
    ).toEqual({ kind: "refused", reason: "revoked" });
  });

  it("continues this device's own capture rather than starting a second", () => {
    expect(mayStartCapture(facts({ localSurveyId: randomUUID() }))).toEqual({ kind: "under_way" });
    // The photograph is allowed exactly there: the visit it is evidence of exists on this phone.
    expect(mayPhotograph(facts({ localSurveyId: randomUUID() })).kind).toBe("allowed");
  });

  it("still lets a legitimate correction revisit be captured (ADR-038)", () => {
    /*
     * The revisit is its **own** assignment with its own response, so the pack carries no
     * instance for it and the ordinary rule admits it. No exception is written for
     * `correctsAssignmentId`, deliberately: an exception would also admit a revisit that has
     * already been captured, which is the same second response under a friendlier name.
     */
    expect(mayStartCapture(facts({ serverStatus: "PENDING" })).kind).toBe("allowed");
    // And the revisit whose own response is already submitted is refused like any other.
    expect(mayStartCapture(facts({ instanceStatus: "SUBMITTED" })).kind).toBe("refused");
  });

  it("has a sentence for every refusal, in both languages, and prints no enum", () => {
    for (const catalogue of Object.values(LOOSE_CATALOGUES)) {
      for (const key of Object.values(CAPTURE_REFUSAL_COPY)) {
        expect(catalogue[key], key).not.toBe("");
        expect(catalogue[key], key).not.toMatch(/[A-Z][A-Z0-9]*_[A-Z0-9_]+/);
      }
    }
  });
});

describe("the card of a predio whose first sheet was filled in from the web", () => {
  let database: LocalTestDatabase;
  const PARCEL = randomUUID();

  /** The three sheets of the delivery, in the order the server sends them. */
  const SHEETS = [
    "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS / ADQUISICIÓN DE TIERRAS",
    "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
    "FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS",
  ] as const;

  const ids = SHEETS.map(() => randomUUID());

  beforeEach(async () => {
    database = openTestDatabase();
    for (const [position, instrumentName] of SHEETS.entries()) {
      await applyAssignments(
        database.db,
        [
          {
            id: ids[position]!,
            // The same parcel, by the server's identifier — which is the only thing the card
            // groups by, and the only thing that may be read as «the same predio».
            parcel: {
              parcelId: PARCEL,
              parcelCode: "1",
              sectorLabel: null,
              chainageLabel: null,
              side: null,
            },
            // The first sheet is finished on the server and this device has never seen it.
            status: position === 0 ? ("COMPLETED" as const) : ("PENDING" as const),
            openVisitId: null,
            instanceId: position === 0 ? randomUUID() : null,
            instanceStatus: position === 0 ? ("SUBMITTED" as const) : null,
            revision: 1,
            correction: null,
          },
        ],
        [],
        { campaignId: randomUUID(), surveyVersionId: randomUUID(), instrumentName, position },
      );
    }
  });

  afterEach(() => database.close());

  it("is one card reading «1 enviada · 2 disponibles», in the delivery's order", async () => {
    const rows = await listAssignments(database.db);
    const cards = groupByParcel(rows);
    expect(cards).toHaveLength(1);
    const card = cards[0]!;

    expect(
      card.summary.map(
        (part) =>
          `${part.count} ${
            part.count === 1
              ? LOOSE_CATALOGUES["es-EC"][`summaryOne${part.state}`]
              : LOOSE_CATALOGUES["es-EC"][`summaryMany${part.state}`]
          }`,
      ),
    ).toEqual(["1 enviada", "2 disponibles"]);

    // The delivery's order, read back through the database — not the alphabet.
    expect(card.sheets.map((sheet) => sheet.instrumentName)).toEqual([...SHEETS]);
    // And the short labels a technician chooses between are distinguishable from each other.
    const labels = card.sheets.map((sheet) => shortSheetLabel(sheet.instrumentName));
    expect(new Set(labels).size).toBe(3);
  });

  it("offers no new capture on the sheet the server already holds", async () => {
    const rows = await listAssignments(database.db);
    const delivered = rows.find((assignment) => assignment.id === ids[0])!;
    expect(mayStartCapture(delivered)).toEqual({ kind: "refused", reason: "already_submitted" });
    expect(mayPhotograph(delivered).kind).toBe("refused");

    // The other two are ordinary work.
    for (const id of [ids[1]!, ids[2]!]) {
      expect(mayStartCapture(rows.find((assignment) => assignment.id === id)!).kind).toBe(
        "allowed",
      );
    }
  });

  it("holds not one answer of it: that it was submitted is not what it said", async () => {
    // The device never captured this sheet and never downloads a response. Showing that it was
    // sent is not showing what was answered (SECURITY.md §10b).
    const surveys = await database.db.getAllAsync<{ id: string }>("select id from local_survey");
    expect(surveys).toHaveLength(0);
    const answers = await database.db.getAllAsync<{ survey_id: string }>(
      "select survey_id from local_answer",
    );
    expect(answers).toHaveLength(0);
  });

  it("keeps a local draft and the conflict when both sides hold work", async () => {
    /*
     * The device is half way through the second sheet when the server reports it submitted —
     * somebody captured it elsewhere. Neither side is overwritten: the answers typed here stay
     * exactly as they were typed (invariant 9), and the sheet asks for a person.
     */
    const surveyId = randomUUID();
    await upsertSurvey(database.db, {
      id: surveyId,
      assignmentId: ids[1]!,
      visitId: null,
      surveyVersionId: VERSION,
      state: "DRAFT",
    });
    await saveAnswer(database.db, surveyId, "p1", { kind: "text", value: "15," }, "15,");

    await applyAssignments(
      database.db,
      [
        {
          id: ids[1]!,
          parcel: {
            parcelId: PARCEL,
            parcelCode: "1",
            sectorLabel: null,
            chainageLabel: null,
            side: null,
          },
          status: "COMPLETED" as const,
          openVisitId: null,
          instanceId: randomUUID(),
          instanceStatus: "SUBMITTED" as const,
          revision: 2,
          correction: null,
        },
      ],
      [],
      {
        campaignId: CAMPAIGN,
        surveyVersionId: VERSION,
        instrumentName: SHEETS[1],
        position: 1,
      },
    );

    const cards = groupByParcel(await listAssignments(database.db));
    const sheet = cards[0]!.sheets.find((entry) => entry.assignmentId === ids[1])!;
    expect(sheet.state).toBe("NEEDS_ATTENTION");
    // The local state is untouched, which is what keeps the answers reachable.
    expect(sheet.surveyState).toBe("DRAFT");

    // And the answer is exactly what was typed, trailing comma included.
    const stored = await readAnswerEntries(database.db, surveyId);
    expect(stored.editTexts.p1).toBe("15,");
    expect(stored.answers.p1).toEqual({ kind: "text", value: "15," });
  });
});

describe("a short label to choose by, and the delivered title untouched", () => {
  const SHEETS = [
    "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS / ADQUISICIÓN DE TIERRAS",
    "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
    "FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS",
  ] as const;

  it("cuts, marks the cut, and never rewords", () => {
    for (const name of SHEETS) {
      const label = shortSheetLabel(name)!;
      expect(label.length).toBeLessThanOrEqual(41);
      // Every word of the label is the delivery's own word, in the delivery's own order.
      const head = label.replace(/…$/u, "");
      expect(name.startsWith(head)).toBe(true);
      if (label.endsWith("…")) expect(name.length).toBeGreaterThan(head.length);
    }
  });

  it("keeps the three distinguishable from one another", () => {
    expect(new Set(SHEETS.map((name) => shortSheetLabel(name))).size).toBe(3);
  });

  it("leaves a title that is already short exactly as it is", () => {
    expect(shortSheetLabel("Ficha socioeconómica")).toBe("Ficha socioeconómica");
    // And holds no map of this project's sheets: another delivery's name passes through the same
    // rule rather than through a list (CLAUDE.md rule 3).
    expect(shortSheetLabel("REGISTRO DE ASISTENCIA")).toBe("REGISTRO DE ASISTENCIA");
  });

  it("says nothing at all when the pack named nothing", () => {
    expect(shortSheetLabel(null)).toBeNull();
    expect(shortSheetLabel("   ")).toBeNull();
  });
});
