import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { LOOSE_CATALOGUES } from "../src/core/loose-copy";
import {
  sheetAttentionReasonOf,
  sheetStateOf,
  type SheetAttentionReason,
} from "../src/core/parcel-cards";
import type { LocalAssignmentRow } from "../src/db/repo";

/**
 * *Requiere atención* was four situations wearing one word, and the screen offered none of them
 * (TD-187).
 *
 * Checked on 15 dec 2026 with work from a closed campaign: the predio read *«! Requiere atención ·
 * Empezada en otro dispositivo»*, the sheet opened on the title, the version, the 79 questions and
 * the photograph section, and **no action and no reason**. Nothing was lost — the server held the
 * responses and coordination read them from the web — but *«it is kept in the database»* is not
 * *«the technician can get it back»*, and the sentence that would have let them finish the work was
 * never said: it has to be captured again, here, against the version in force.
 *
 * What these assertions hold is the part a screenshot cannot: the reason and the state it explains
 * are derived from the same row and can never disagree.
 */

const row = (over: Partial<LocalAssignmentRow> = {}): LocalAssignmentRow => ({
  id: randomUUID(),
  parcelId: randomUUID(),
  parcelCode: "156",
  ownerReference: null,
  sectorLabel: "Bramadora – La Alegría",
  chainageLabel: "0+103",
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
  instrumentName: "FICHA DE LEVANTAMIENTO DE INFORMACIÓN",
  localSurveyId: null,
  localVisitId: null,
  surveyState: "NOT_STARTED",
  lastMessage: null,
  instrumentPosition: null,
  ...over,
});

describe("por qué una ficha requiere atención", () => {
  it("el trabajo retirado nombra a quien lo retiró, no al técnico", () => {
    const fila = row({ revokedAt: "2026-12-14T10:00:00.000Z", surveyState: "DRAFT" });
    expect(sheetStateOf(fila)).toBe("NEEDS_ATTENTION");
    expect(sheetAttentionReasonOf(fila)).toBe("ASSIGNMENT_REVOKED");
  });

  it("un borrador en otro teléfono dice expresamente que hay que levantarla de nuevo", () => {
    // El caso observado: el servidor tiene una instancia sin enviar y este aparato no tiene nada.
    const fila = row({ instanceId: randomUUID(), instanceStatus: "IN_PROGRESS" });
    expect(sheetStateOf(fila)).toBe("NEEDS_ATTENTION");
    expect(sheetAttentionReasonOf(fila)).toBe("DRAFT_ON_ANOTHER_DEVICE");

    // La frase es la mitad de la corrección: tiene que decir *de nuevo*, porque las respuestas
    // están en el otro aparato y este producto no las mueve de un teléfono a otro.
    expect(LOOSE_CATALOGUES["es-EC"].attentionDRAFT_ON_ANOTHER_DEVICE).toMatch(/de nuevo/);
    expect(LOOSE_CATALOGUES.en.attentionDRAFT_ON_ANOTHER_DEVICE).toMatch(/again/);
  });

  it("un borrador propio contra una enviada no pisa ninguna de las dos", () => {
    const fila = row({ surveyState: "DRAFT", instanceStatus: "SUBMITTED" });
    expect(sheetStateOf(fila)).toBe("NEEDS_ATTENTION");
    expect(sheetAttentionReasonOf(fila)).toBe("SUBMITTED_WHILE_DRAFTING");
    // Nada de la frase puede sonar a que el técnico elija: la corrección la decide coordinación.
    expect(LOOSE_CATALOGUES["es-EC"].attentionSUBMITTED_WHILE_DRAFTING).toMatch(/coordinación/);
  });

  it("una enviada desde otro aparato no requiere atención y no inventa un motivo", () => {
    const fila = row({ instanceStatus: "SUBMITTED" });
    expect(sheetStateOf(fila)).toBe("SYNCED");
    expect(sheetAttentionReasonOf(fila)).toBeNull();
  });

  it("lo que este teléfono envió y está en vuelo no es una alarma", () => {
    for (const surveyState of ["READY_TO_SYNC", "SYNCING"] as const) {
      const fila = row({ surveyState, instanceStatus: "SUBMITTED" });
      expect(sheetStateOf(fila)).toBe("READY_TO_SYNC");
      expect(sheetAttentionReasonOf(fila)).toBeNull();
    }
  });

  /**
   * La aserción que sostiene la corrección: **un motivo exactamente cuando hay alarma**.
   *
   * Si una de las dos derivaciones cambiara sin la otra, la pantalla diría *Requiere atención* sin
   * explicación — el defecto de partida — o explicaría algo que no está pasando, que es peor.
   */
  it("hay motivo si y sólo si el estado es NEEDS_ATTENTION", () => {
    const casos: ReadonlyArray<Partial<LocalAssignmentRow>> = [
      {},
      { surveyState: "DRAFT" },
      { surveyState: "READY_TO_SYNC" },
      { surveyState: "SYNCING" },
      { surveyState: "SYNCED" },
      { instanceStatus: "SUBMITTED" },
      { instanceStatus: "IN_PROGRESS" },
      { instanceId: randomUUID() },
      { surveyState: "DRAFT", instanceStatus: "SUBMITTED" },
      { surveyState: "DRAFT", instanceStatus: "IN_PROGRESS" },
      { surveyState: "SYNCED", instanceStatus: "SUBMITTED" },
      { revokedAt: "2026-12-14T10:00:00.000Z" },
      { revokedAt: "2026-12-14T10:00:00.000Z", surveyState: "SYNCED" },
      { revokedAt: "2026-12-14T10:00:00.000Z", instanceStatus: "SUBMITTED" },
      { serverStatus: "COMPLETED" },
      { serverStatus: "COMPLETED", surveyState: "DRAFT" },
    ];
    for (const over of casos) {
      const fila = row(over);
      const conMotivo = sheetAttentionReasonOf(fila) !== null;
      expect(conMotivo, JSON.stringify(over)).toBe(sheetStateOf(fila) === "NEEDS_ATTENTION");
    }
  });

  it("cada motivo tiene frase en los dos idiomas y ninguna está vacía", () => {
    const motivos: ReadonlyArray<SheetAttentionReason> = [
      "ASSIGNMENT_REVOKED",
      "DRAFT_ON_ANOTHER_DEVICE",
      "SUBMITTED_WHILE_DRAFTING",
      "UNCLASSIFIED_LOCAL_STATE",
    ];
    for (const locale of ["es-EC", "en"] as const) {
      for (const motivo of motivos) {
        const frase = LOOSE_CATALOGUES[locale][`attention${motivo}`];
        expect(frase.length, `${locale} ${motivo}`).toBeGreaterThan(40);
        // Nada de SCREAMING_SNAKE_CASE en pantalla (ADR-025, invariante del vocabulario).
        expect(frase).not.toMatch(/[A-Z]{2,}_[A-Z]{2,}/);
      }
    }
  });

  it("ningún motivo declara incumplimiento ni culpa a nadie (invariante 11)", () => {
    const prohibidas = [
      /incumplimiento/i,
      /infracci[oó]n/i,
      /error detectado/i,
      /no conforme/i,
      /el sistema determina/i,
      /perdi[oó]/i,
      /se perdieron/i,
    ];
    for (const locale of ["es-EC", "en"] as const) {
      const catalogue = LOOSE_CATALOGUES[locale];
      for (const frase of [
        catalogue.attentionASSIGNMENT_REVOKED,
        catalogue.attentionDRAFT_ON_ANOTHER_DEVICE,
        catalogue.attentionSUBMITTED_WHILE_DRAFTING,
        catalogue.attentionUNCLASSIFIED_LOCAL_STATE,
      ]) {
        for (const prohibida of prohibidas) {
          expect(frase, `${locale} ${prohibida}`).not.toMatch(prohibida);
        }
      }
    }
  });
});
