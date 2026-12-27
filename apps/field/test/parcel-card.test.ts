import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  cardStateOf,
  groupByParcel,
  hasUnidentifiedParcel,
  remoteCaptureOf,
  summariseSheets,
} from "../src/core/parcel-cards";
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
  ownerReference: null,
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
  instrumentPosition: null,
  ...over,
});

/** The three sheets of this delivery, in the order the server sends them. */
const DELIVERED_SHEETS = [
  "FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS / ADQUISICIÓN DE TIERRAS",
  "ANÁLISIS DE PRECIO COMERCIAL DE PREDIOS AFECTADOS",
  "FORMULARIO DE IDENTIFICACIÓN Y VALORACIÓN DE SERVICIOS ECOSISTÉMICOS",
] as const;

/** What the card reads out, as the screen composes it: `1 enviada · 2 disponibles`. */
const summaryText = (
  summary: ReturnType<typeof summariseSheets>,
  locale: "es-EC" | "en" = "es-EC",
): string =>
  summary
    .map((part) => {
      const catalogue = LOOSE_CATALOGUES[locale];
      const word =
        part.count === 1
          ? catalogue[`summaryOne${part.state}`]
          : catalogue[`summaryMany${part.state}`];
      return `${part.count} ${word}`;
    })
    .join(" · ");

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

/**
 * **Defect 1 — a response already submitted from the web read as *Sin iniciar*.**
 *
 * Reproduced before it was fixed: with the server holding the assignment as `COMPLETED` and its
 * instance as `SUBMITTED`, and **no `local_survey` row at all** — a clean installation, or a
 * device that never captured this sheet — `sheetStateOf` answered from `row.surveyState`, which
 * `listAssignments` resolves to `NOT_STARTED` precisely because there is no local row. So the card
 * offered *Iniciar* on all three sheets of a predio one of whose interviews was finished.
 *
 * The absence of a local row is not evidence that nothing was captured.
 */
describe("a sheet the server already holds, on a device that holds nothing", () => {
  const A = randomUUID();

  const submittedElsewhere = (over: Partial<LocalAssignmentRow> = {}) =>
    row({
      parcelId: A,
      serverStatus: "COMPLETED",
      instanceId: randomUUID(),
      instanceStatus: "SUBMITTED",
      localSurveyId: null,
      surveyState: "NOT_STARTED",
      ...over,
    });

  it("reads «1 enviada · 2 disponibles», not «sin iniciar» with three starts", () => {
    const [first, second, third] = freshParcel(A, "021");
    const cards = groupByParcel([
      { ...first!, ...submittedElsewhere(), instrumentName: first!.instrumentName },
      second!,
      third!,
    ]);
    expect(cards).toHaveLength(1);
    const card = cards[0]!;

    // The sentence the owner's own measure asks for.
    expect(summaryText(card.summary)).toBe("1 enviada · 2 disponibles");
    expect(summaryText(card.summary, "en")).toBe("1 submitted · 2 available");

    // And the delivered sheet is not offered as a fresh start.
    const delivered = card.sheets.find((sheet) => sheet.state === "SYNCED")!;
    expect(delivered.action).toBe("OPEN");
    expect(delivered.remoteCapture).toBe("SUBMITTED_ELSEWHERE");
    expect(delivered.holdsLocalWork).toBe(false);
    expect(card.sheets.filter((sheet) => sheet.action === "START")).toHaveLength(2);
  });

  it("owes nothing for it: the delivery was not this device's to make", () => {
    const cards = groupByParcel([submittedElsewhere()]);
    expect(cards[0]!.sheets[0]!.owed).toBe(false);
    expect(cards[0]!.owed).toBe(0);
  });

  it("reads a draft started on another device as needing a person, never as available", () => {
    // The server holds an instance it has not been told is finished, and this phone has none of
    // its answers. Starting over here would be a second capture of one interview.
    const cards = groupByParcel([
      submittedElsewhere({ serverStatus: "IN_PROGRESS", instanceStatus: "IN_PROGRESS" }),
    ]);
    expect(cards[0]!.sheets[0]!.state).toBe("NEEDS_ATTENTION");
    expect(cards[0]!.sheets[0]!.remoteCapture).toBe("DRAFT_ELSEWHERE");
    expect(cards[0]!.sheets[0]!.action).toBe("OPEN");
    // Nothing is owed by this device for work it never did.
    expect(cards[0]!.owed).toBe(0);
  });

  it("keeps a local draft and the conflict, and claims nothing about the remote response", () => {
    /*
     * The incompatible case: a draft being typed on this phone against a response the server
     * already holds as submitted. Neither side is overwritten — invariant 9 — and the sheet says
     * a person has to settle it. The local state is untouched, which is what keeps the answers.
     */
    const cards = groupByParcel([
      submittedElsewhere({ surveyState: "DRAFT", localSurveyId: randomUUID() }),
    ]);
    const sheet = cards[0]!.sheets[0]!;
    expect(sheet.state).toBe("NEEDS_ATTENTION");
    expect(sheet.surveyState).toBe("DRAFT");
    expect(sheet.holdsLocalWork).toBe(true);
    // Still owed: this device is holding answers nobody has.
    expect(sheet.owed).toBe(true);
  });

  it("does not raise a conflict over our own submission in flight", () => {
    // `READY_TO_SYNC` with the server saying SUBMITTED is the commonest sequence there is: our
    // submit arrived and the receipt did not. Crying conflict there teaches people to ignore it.
    const cards = groupByParcel([
      submittedElsewhere({ surveyState: "READY_TO_SYNC", localSurveyId: randomUUID() }),
    ]);
    expect(cards[0]!.sheets[0]!.state).toBe("READY_TO_SYNC");
  });

  it("reads the server's two statements independently", () => {
    expect(
      remoteCaptureOf({ serverStatus: "COMPLETED", instanceId: null, instanceStatus: null }),
    ).toBe("SUBMITTED_ELSEWHERE");
    expect(
      remoteCaptureOf({ serverStatus: "PENDING", instanceId: "i", instanceStatus: "SUBMITTED" }),
    ).toBe("SUBMITTED_ELSEWHERE");
    expect(
      remoteCaptureOf({ serverStatus: "IN_PROGRESS", instanceId: "i", instanceStatus: null }),
    ).toBe("DRAFT_ELSEWHERE");
    expect(
      remoteCaptureOf({ serverStatus: "PENDING", instanceId: null, instanceStatus: null }),
    ).toBe("NONE");
  });
});

/**
 * **Defect 2 — the summary said *Sin iniciar* with one sheet already synced.**
 *
 * `cardStateOf` answers *what must be acted on first*, and `NOT_STARTED` outranks `SYNCED` there
 * for a good reason: a predio with two untouched sheets is not finished. Printing that one word as
 * the card's **summary** is the defect — it is false about the sheet that was delivered, and false
 * in the direction that hides work a technician has already done.
 */
describe("what the card reads out", () => {
  const A = randomUUID();
  const sheetsOf = (states: ReadonlyArray<LocalAssignmentRow["surveyState"]>) =>
    groupByParcel(
      states.map((surveyState) =>
        row({
          parcelId: A,
          surveyState,
          localSurveyId: surveyState === "NOT_STARTED" ? null : randomUUID(),
        }),
      ),
    )[0]!;

  it("counts one delivered sheet beside two available ones", () => {
    const card = sheetsOf(["SYNCED", "NOT_STARTED", "NOT_STARTED"]);
    expect(summaryText(card.summary)).toBe("1 enviada · 2 disponibles");
    // The word that used to be the whole summary is still the thing to act on first, unchanged.
    expect(card.state).toBe("NOT_STARTED");
  });

  it("puts what needs acting on first, then what is done, then what is free", () => {
    expect(summaryText(sheetsOf(["SYNCED", "CONFLICT", "NOT_STARTED"]).summary)).toBe(
      "1 requiere atención · 1 enviada · 1 disponible",
    );
    expect(summaryText(sheetsOf(["DRAFT", "READY_TO_SYNC", "SYNCED"]).summary)).toBe(
      "1 por sincronizar · 1 en borrador · 1 enviada",
    );
  });

  it("says a predio is delivered only when every sheet is", () => {
    const card = sheetsOf(["SYNCED", "SYNCED", "SYNCED"]);
    expect(summaryText(card.summary)).toBe("3 enviadas");
    expect(card.state).toBe("SYNCED");
    expect(card.owed).toBe(0);
  });

  it("names nothing that is not there", () => {
    expect(summariseSheets([])).toEqual([]);
    expect(sheetsOf(["NOT_STARTED"]).summary.map((part) => part.state)).toEqual(["NOT_STARTED"]);
  });

  it("still counts as a debt only what this device holds undelivered", () => {
    // The distinction the card already made, and it survives: an available sheet nobody started
    // is not synchronisation debt; a draft and a submitted-on-device sheet are.
    expect(sheetsOf(["NOT_STARTED", "NOT_STARTED", "SYNCED"]).owed).toBe(0);
    expect(sheetsOf(["DRAFT", "READY_TO_SYNC", "NOT_STARTED"]).owed).toBe(2);
  });
});

/**
 * **Defect 3 — the three sheets appeared alphabetically, not in the delivery's order.**
 *
 * With the delivered titles, alphabetical is wrong in a way a technician notices immediately:
 * *ANÁLISIS DE PRECIO COMERCIAL…* sorts before *FICHA DE LEVANTAMIENTO…*, so the delivery's second
 * form is offered first. The order belongs to the project's instruments, so the device stores the
 * position the pack arrived in and never re-decides it (CLAUDE.md rule 3).
 */
describe("the order of a predio's sheets", () => {
  const A = randomUUID();

  it("was alphabetical, which puts the delivery's second sheet first", () => {
    // The defect, stated as arithmetic: this is what sorting by the name produces.
    expect([...DELIVERED_SHEETS].sort((a, b) => a.localeCompare(b))[0]).toBe(DELIVERED_SHEETS[1]);
  });

  it("follows the position the server sent, whatever the names are", () => {
    const shuffled = [2, 0, 1].map((position) =>
      row({
        parcelId: A,
        instrumentName: DELIVERED_SHEETS[position]!,
        instrumentPosition: position,
      }),
    );
    expect(groupByParcel(shuffled)[0]!.sheets.map((sheet) => sheet.instrumentName)).toEqual([
      ...DELIVERED_SHEETS,
    ]);
  });

  it("puts a sheet with no position last, and never at zero", () => {
    const rows = [
      row({ parcelId: A, instrumentName: "Sin posición", instrumentPosition: null }),
      row({ parcelId: A, instrumentName: DELIVERED_SHEETS[0]!, instrumentPosition: 0 }),
    ];
    expect(groupByParcel(rows)[0]!.sheets.map((sheet) => sheet.instrumentName)).toEqual([
      DELIVERED_SHEETS[0]!,
      "Sin posición",
    ]);
  });

  it("is total, so every phone and every refresh agree", () => {
    const same = (seed: ReadonlyArray<number>) =>
      groupByParcel(
        seed.map((position) =>
          row({
            id: `assignment-${position}`,
            parcelId: A,
            instrumentName: DELIVERED_SHEETS[position]!,
            instrumentPosition: position,
          }),
        ),
      )[0]!.sheets.map((sheet) => sheet.assignmentId);
    expect(same([0, 1, 2])).toEqual(same([2, 1, 0]));
  });
});

/**
 * *Por completar* y *por enviar* no son la misma cuenta, tampoco en la tarjeta (TD-187).
 *
 * La ficha a medio escribir no espera cobertura: espera a que alguien la termine. El distintivo
 * de envío contaba las dos, así que un técnico con dos borradores leía «2 fichas pendientes de
 * envío» y se iba a buscar señal, que es el único consejo que no podía funcionar.
 */
describe("la tarjeta separa lo que falta terminar de lo que falta enviar", () => {
  it("un borrador cuenta como pendiente del aparato y no como pendiente de envío", () => {
    const parcelId = randomUUID();
    const cards = groupByParcel([
      row({ parcelId, instrumentName: DELIVERED_SHEETS[0], surveyState: "DRAFT" }),
      row({ parcelId, instrumentName: DELIVERED_SHEETS[1], surveyState: "DRAFT" }),
      row({ parcelId, instrumentName: DELIVERED_SHEETS[2], surveyState: "READY_TO_SYNC" }),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.owed).toBe(3);
    expect(cards[0]!.owedDrafts).toBe(2);
    // Lo que el distintivo de envío dice: sólo la terminada.
    expect(cards[0]!.owed - cards[0]!.owedDrafts).toBe(1);
  });

  it("sin borradores las dos cuentas coinciden, y sin nada terminado el envío es cero", () => {
    const soloBorradores = groupByParcel([
      row({ instrumentName: DELIVERED_SHEETS[0], surveyState: "DRAFT" }),
    ]);
    expect(soloBorradores[0]!.owed - soloBorradores[0]!.owedDrafts).toBe(0);
    expect(soloBorradores[0]!.owedDrafts).toBe(1);

    const soloTerminadas = groupByParcel([
      row({ instrumentName: DELIVERED_SHEETS[0], surveyState: "READY_TO_SYNC" }),
    ]);
    expect(soloTerminadas[0]!.owedDrafts).toBe(0);
    expect(soloTerminadas[0]!.owed).toBe(1);
  });

  it("ni «sin iniciar» ni «enviada» entran en ninguna de las dos", () => {
    const parcelId = randomUUID();
    const cards = groupByParcel([
      row({ parcelId, instrumentName: DELIVERED_SHEETS[0], surveyState: "NOT_STARTED" }),
      row({ parcelId, instrumentName: DELIVERED_SHEETS[1], surveyState: "SYNCED" }),
    ]);
    expect(cards[0]!.owed).toBe(0);
    expect(cards[0]!.owedDrafts).toBe(0);
  });

  it("las dos frases dicen cosas distintas en los dos idiomas", () => {
    for (const copia of Object.values(LOOSE_CATALOGUES)) {
      expect(copia.owedDrafts).not.toBe(copia.owedSome);
      expect(copia.owedDrafts.length).toBeGreaterThan(8);
      expect(copia.owedSome.length).toBeGreaterThan(8);
    }
  });
});
