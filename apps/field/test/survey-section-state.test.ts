import { describe, expect, it } from "vitest";

import { surveySectionState } from "../src/core/survey-section-state";

/**
 * The four states of the *Encuestas* section, and the one that was wrong until now.
 *
 * The screen asked `pack === null` for both *nothing downloaded* and *downloaded, no sheets*, so a
 * phone on its first run read a sentence about a project it did not have. The states are separated
 * here because a condition nobody can assert is a condition nobody checks.
 */
describe("qué dice la sección de encuestas", () => {
  it("sin vía descargada, no afirma nada sobre el servidor", () => {
    expect(surveySectionState({ hasProject: false, hasSurveyWork: false, visibleCount: 0 })).toBe(
      "no-project",
    );
  });

  it("sin vía descargada, sigue siendo lo mismo aunque hubiese filas sueltas", () => {
    // `looseCaptures` lives outside the pack and survives every refresh: it must not make the
    // device claim it holds a road.
    expect(surveySectionState({ hasProject: false, hasSurveyWork: false, visibleCount: 7 })).toBe(
      "no-project",
    );
  });

  it("con vía y sin campaña, dice que no hay fichas *en esta vía*", () => {
    expect(surveySectionState({ hasProject: true, hasSurveyWork: false, visibleCount: 0 })).toBe(
      "no-sheets-here",
    );
  });

  it("con campaña y nada que coincida, es el buscador y no una ausencia", () => {
    expect(surveySectionState({ hasProject: true, hasSurveyWork: true, visibleCount: 0 })).toBe(
      "none-match",
    );
  });

  it("con fichas, es la lista", () => {
    expect(surveySectionState({ hasProject: true, hasSurveyWork: true, visibleCount: 3 })).toBe(
      "sheets",
    );
  });

  it("los cuatro estados son distintos entre sí", () => {
    const todos = [
      surveySectionState({ hasProject: false, hasSurveyWork: false, visibleCount: 0 }),
      surveySectionState({ hasProject: true, hasSurveyWork: false, visibleCount: 0 }),
      surveySectionState({ hasProject: true, hasSurveyWork: true, visibleCount: 0 }),
      surveySectionState({ hasProject: true, hasSurveyWork: true, visibleCount: 1 }),
    ];
    expect(new Set(todos).size).toBe(4);
  });
});
