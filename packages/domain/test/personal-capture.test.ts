import { describe, expect, it } from "vitest";
import {
  assertPersonalCaptureAllowed,
  PersonalCaptureNotAuthorized,
} from "../src/field/personal-capture";

describe("una campaña identificable no se activa", () => {
  it("deja pasar un cuestionario sin preguntas personales en cualquier régimen", () => {
    for (const regime of ["LIVE_OPERATIONAL", "HISTORICAL_OBSERVED", "DEMO_SIMULATION"]) {
      expect(() =>
        assertPersonalCaptureAllowed({ regime, personalQuestionCount: 0 }),
      ).not.toThrow();
    }
  });

  it("deja pasar un cuestionario con preguntas personales si es una simulación", () => {
    expect(() =>
      assertPersonalCaptureAllowed({ regime: "DEMO_SIMULATION", personalQuestionCount: 8 }),
    ).not.toThrow();
  });

  it("rechaza una sola pregunta personal fuera de la simulación", () => {
    expect(() =>
      assertPersonalCaptureAllowed({ regime: "LIVE_OPERATIONAL", personalQuestionCount: 1 }),
    ).toThrow(PersonalCaptureNotAuthorized);
  });

  it("rechaza también un régimen histórico", () => {
    expect(() =>
      assertPersonalCaptureAllowed({ regime: "HISTORICAL_OBSERVED", personalQuestionCount: 4 }),
    ).toThrow(/personal_capture_not_authorized/);
  });

  it("un régimen desconocido no es una excepción", () => {
    expect(() => assertPersonalCaptureAllowed({ regime: "", personalQuestionCount: 1 })).toThrow(
      PersonalCaptureNotAuthorized,
    );
  });

  it("el motivo nombra el recuento y el régimen, y no una pregunta", () => {
    try {
      assertPersonalCaptureAllowed({ regime: "LIVE_OPERATIONAL", personalQuestionCount: 8 });
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("8 question(s)");
      expect(message).toContain("LIVE_OPERATIONAL");
      expect(message).toContain("DEMO_SIMULATION");
    }
  });

  /**
   * La razón cambió, y la negativa no.
   *
   * Hasta ADR-056 el motivo era que no había destino. Ahora lo hay —
   * `pii.survey_answer_value` — y lo que sigue faltando es la revisión de privacidad, legal y de
   * encargados de §10a, que es una decisión de personas. Esta prueba existe porque un mensaje que
   * siguiera diciendo «no hay dónde guardarlo» mandaría a quien lo lea a construir algo que ya
   * está, en vez de a pedir la revisión que falta.
   */
  it("dice que el destino existe y que lo que falta es la revisión de §10a", () => {
    try {
      assertPersonalCaptureAllowed({ regime: "LIVE_OPERATIONAL", personalQuestionCount: 13 });
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("pii.survey_answer_value");
      expect(message).toContain("§10a");
      expect(message).toContain("necessary and not");
      // Y ya no manda a nadie a construir el destino.
      expect(message).not.toContain("TD-137");
    }
  });
});
