import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cardStateOf, groupByParcel, hasUnidentifiedParcel } from "../src/core/parcel-cards";
import { LOOSE_CATALOGUES } from "../src/core/loose-copy";
import { countPendingWork } from "../src/core/project-switch";
import { applyAssignments, listAssignments, type LocalAssignmentRow } from "../src/db/repo";
import { summarisePendingWork } from "../src/db/repo-v4";
import { openTestDatabase, type LocalTestDatabase } from "./support/local-db";

/**
 * *Mi trabajo* is a list of **predios**, and this is the arithmetic that makes it one.
 *
 * The owner's own measure: assign a predio in the web, refresh the phone, and find **one card
 * with three surveys** — not three rows reading *Predio 021* under three headings. The three are
 * independent: submitting the first must not close the other two, and two of them being untouched
 * must not be reported as a synchronisation debt.
 */

const row = (over: Partial<LocalAssignmentRow> = {}): LocalAssignmentRow => ({
  id: randomUUID(),
  parcelId: randomUUID(),
  parcelCode: "021",
  sectorLabel: "Bramadora – La Alegría",
  chainageLabel: "2+840",
  side: "left",
  serverStatus: "PENDING",
  openVisitId: null,
  instanceId: null,
  instanceStatus: null,
  revokedAt: null,
  conflictReason: null,
  correctsAssignmentId: null,
  correctionReason: null,
  correctionRequestedAt: null,
  campaignId: randomUUID(),
  surveyVersionId: randomUUID(),
  instrumentName: "Afectaciones y adquisición de tierras",
  localSurveyId: null,
  localVisitId: null,
  surveyState: "NOT_STARTED",
  lastMessage: null,
  ...over,
});

/** One predio, the three delivered sheets, freshly assigned and untouched. */
function freshParcel(parcelId: string, parcelCode: string): LocalAssignmentRow[] {
  return [
    row({ parcelId, parcelCode, instrumentName: "Afectaciones y adquisición de tierras" }),
    row({ parcelId, parcelCode, instrumentName: "Análisis de precio comercial" }),
    row({ parcelId, parcelCode, instrumentName: "Servicios ecosistémicos" }),
  ];
}

describe("two predios assigned to one technician", () => {
  const A = randomUUID();
  const B = randomUUID();
  const rows = [...freshParcel(A, "021"), ...freshParcel(B, "022")];

  it("are two cards with six accesses, and nothing started or pending", () => {
    const cards = groupByParcel(rows);
    expect(cards).toHaveLength(2);
    expect(cards.flatMap((card) => card.sheets)).toHaveLength(6);
    // Every sheet is available with no answers, and every one offers to be started.
    expect(cards.flatMap((card) => card.sheets).map((sheet) => sheet.action)).toEqual(
      Array.from({ length: 6 }, () => "START"),
    );
    /*
     * **An available, unstarted sheet is not a synchronisation debt.** Nothing is owed, the card
     * says *Sin iniciar*, and the figure that feeds the chip, the badge and the sign-out refusal
     * stays at zero. There are also no local survey rows at all for these: a `local_survey` is
     * written by *Iniciar visita* and by nothing else, which is why `summarisePendingWork` counts
     * none of this (`pending-count.test.ts` holds that half).
     */
    expect(cards.map((card) => card.owed)).toEqual([0, 0]);
    expect(cards.map((card) => card.state)).toEqual(["NOT_STARTED", "NOT_STARTED"]);
  });

  it("keep the predio's own identity on the card, and the order of the road", () => {
    const cards = groupByParcel(rows);
    expect(cards.map((card) => card.parcelId)).toEqual([A, B]);
    expect(cards.map((card) => card.parcelCode)).toEqual(["021", "022"]);
    expect(cards[0]?.locateAssignmentId).toBe(rows[0]?.id);
  });

  it("order the sheets the same way on every phone", () => {
    // Alphabetical by the sheet's own name: the product declares no order for its instruments,
    // and an order that changes between refreshes is a different screen every morning.
    const shuffled = [rows[2]!, rows[0]!, rows[1]!];
    expect(groupByParcel(shuffled)[0]?.sheets.map((sheet) => sheet.instrumentName)).toEqual([
      "Afectaciones y adquisición de tierras",
      "Análisis de precio comercial",
      "Servicios ecosistémicos",
    ]);
  });
});

describe("submitting one sheet", () => {
  const A = randomUUID();

  it("leaves the other two available", () => {
    const [first, second, third] = freshParcel(A, "021");
    const cards = groupByParcel([
      { ...first!, surveyState: "SYNCED", localSurveyId: randomUUID() },
      second!,
      third!,
    ]);
    expect(cards).toHaveLength(1);
    const sheets = cards[0]!.sheets;
    expect(sheets.filter((sheet) => sheet.action === "START")).toHaveLength(2);
    expect(sheets.filter((sheet) => sheet.state === "SYNCED")).toHaveLength(1);
    // The delivered one is read-only — *Ver ficha*, never *Continuar* over frozen answers.
    expect(sheets.find((sheet) => sheet.state === "SYNCED")?.action).toBe("OPEN");
    // And the card is **not** *Enviada*: a predio with two sheets untouched is not finished.
    expect(cards[0]!.state).toBe("NOT_STARTED");
    expect(cards[0]!.owed).toBe(0);
  });

  it("counts only what is really owed", () => {
    const [first, second, third] = freshParcel(A, "021");
    const cards = groupByParcel([
      { ...first!, surveyState: "READY_TO_SYNC" },
      { ...second!, surveyState: "DRAFT" },
      third!,
    ]);
    // Submitted-on-device and half-filled are owed; untouched is not.
    expect(cards[0]!.owed).toBe(2);
    // And the card reports the thing a person must act on first.
    expect(cards[0]!.state).toBe("DRAFT");
  });
});

describe("a predio this device cannot identify", () => {
  it("is never merged with another, not even by an identical code", () => {
    /*
     * The dangerous case. Two rows written by a build that did not store `parcelId`, both
     * carrying the code *021* — which is unique per **project** and is retyped by people.
     * Grouping them would present two predios as one, and a technician would fill one predio's
     * sheet believing it belonged to the other.
     */
    const cards = groupByParcel([
      row({ parcelId: null, parcelCode: "021" }),
      row({ parcelId: null, parcelCode: "021" }),
    ]);
    expect(cards).toHaveLength(2);
    expect(hasUnidentifiedParcel(cards)).toBe(true);
    expect(cards.every((card) => card.parcelId === null)).toBe(true);
  });

  it("keeps its drafts and asks to be updated", () => {
    const cards = groupByParcel([
      row({ parcelId: null, surveyState: "DRAFT", localSurveyId: randomUUID() }),
    ]);
    // Not discarded and not hidden: the work is there, and it is owed.
    expect(cards[0]!.sheets[0]!.state).toBe("DRAFT");
    expect(cards[0]!.owed).toBe(1);
    // The sentence it is shown with names the one action that fixes it, in both languages.
    for (const catalogue of Object.values(LOOSE_CATALOGUES)) {
      expect(catalogue.parcelUnidentified).not.toBe("");
      expect(catalogue.parcelUnidentifiedBody).not.toBe("");
    }
  });

  it("never renders a number that nobody measured", () => {
    const cards = groupByParcel([row({ parcelId: null, parcelCode: "" })]);
    /*
     * «Predio 0» was the observed symptom of grouping by something that was not an identity. A
     * blank code is reported as blank — `hasCode` false, and the screen prints *Predio sin
     * código* — and never as `0`, `—` or a list position.
     */
    expect(cards[0]!.hasCode).toBe(false);
    expect(cards[0]!.parcelCode).toBe("");
    for (const catalogue of Object.values(LOOSE_CATALOGUES)) {
      expect(catalogue.parcelWithoutCode).not.toMatch(/\b0\b/);
      expect(catalogue.parcelCardHeading).not.toMatch(/\b0\b/);
    }
  });
});

describe("the card's own state", () => {
  it("reports what must be acted on first, and *Enviada* only when everything is", () => {
    const sheets = (states: ReadonlyArray<LocalAssignmentRow["surveyState"]>) =>
      groupByParcel(states.map((surveyState) => row({ parcelId: "p", surveyState })))[0]!.sheets;

    expect(cardStateOf(sheets(["SYNCED", "SYNCED", "SYNCED"]))).toBe("SYNCED");
    expect(cardStateOf(sheets(["SYNCED", "CONFLICT", "DRAFT"]))).toBe("NEEDS_ATTENTION");
    expect(cardStateOf(sheets(["SYNCED", "READY_TO_SYNC"]))).toBe("READY_TO_SYNC");
    expect(cardStateOf(sheets(["SYNCED", "NOT_STARTED"]))).toBe("NOT_STARTED");
  });

  it("asks for attention on a revoked assignment whatever its survey says", () => {
    // The server took the work away and the device is still holding what was captured against it.
    const cards = groupByParcel([row({ revokedAt: "2026-12-11T00:00:00.000Z" })]);
    expect(cards[0]!.sheets[0]!.state).toBe("NEEDS_ATTENTION");
    expect(cards[0]!.sheets[0]!.action).toBe("REVIEW");
    expect(cards[0]!.sheets[0]!.revoked).toBe(true);
  });
});

describe("the same two predios, written through the repository", () => {
  let database: LocalTestDatabase;
  const CAMPAIGN = randomUUID();
  const VERSION = randomUUID();
  const A = randomUUID();
  const B = randomUUID();

  const packed = (parcelId: string, parcelCode: string) => ({
    id: randomUUID(),
    parcel: { parcelId, parcelCode, sectorLabel: null, chainageLabel: null, side: null },
    status: "PENDING" as const,
    openVisitId: null,
    instanceId: null,
    instanceStatus: null,
    revision: 1,
    correction: null,
  });

  beforeEach(async () => {
    database = openTestDatabase();
    await database.db.runAsync(
      `insert into field_pack (id, tenant_slug, project_slug, project_name, locality, campaign_id,
         campaign_name, survey_version_id, survey_version_label, technician_user_id,
         technician_email, issued_at, expires_at, validity_basis, cursor, payload)
       values (1, 't', 'p', 'Proyecto', null, ?, 'Afectaciones', ?, 'v1', ?, 'a@b.c',
               '2026-12-11T00:00:00.000Z', '2026-12-18T00:00:00.000Z', 'session', '0', '{}')`,
      CAMPAIGN,
      VERSION,
      randomUUID(),
    );
    // The three delivered sheets of the two predios, as three instrument-scoped writes — which is
    // how the pull writes them (migración 0065).
    for (const instrumentName of [
      "Afectaciones y adquisición de tierras",
      "Análisis de precio comercial",
      "Servicios ecosistémicos",
    ]) {
      await applyAssignments(database.db, [packed(A, "021"), packed(B, "022")], [], {
        campaignId: randomUUID(),
        surveyVersionId: randomUUID(),
        instrumentName,
      });
    }
  });

  afterEach(() => database.close());

  it("are two cards, six accesses, no survey instance and nothing pending", async () => {
    const cards = groupByParcel(await listAssignments(database.db));
    expect(cards).toHaveLength(2);
    expect(cards.flatMap((card) => card.sheets)).toHaveLength(6);

    /*
     * **Zero local survey instances.** A `local_survey` row is written by *Iniciar visita* and by
     * nothing else, so six available sheets are six rows of nothing. Asserted against the
     * database rather than reasoned about, because this is the property that keeps a freshly
     * assigned predio out of every pending figure.
     */
    const surveys = await database.db.getAllAsync<{ id: string }>("select id from local_survey");
    expect(surveys).toHaveLength(0);
    const visits = await database.db.getAllAsync<{ id: string }>("select id from local_visit");
    expect(visits).toHaveLength(0);

    // And nothing is owed, by the same arithmetic the chip, the badge and the sign-out guard read.
    const pending = await summarisePendingWork(database.db);
    expect(countPendingWork(pending)).toBe(0);
    expect(cards.map((card) => card.owed)).toEqual([0, 0]);
  });
});
