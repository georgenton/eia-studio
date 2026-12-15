import { describe, expect, it } from "vitest";

import {
  assertLooseCaptureRegimeAllowed,
  assertPersonalCaptureAllowed,
  authorizesPersonalCapture,
  PersonalCaptureNotAuthorized,
  parsePersonalCaptureAuthorization,
  readPersonalCaptureAuthorization,
  type PersonalCaptureAuthorization,
} from "../src/field";

const AHORA = new Date("2026-12-15T20:00:00.000Z");

function autorizacion(
  cambios: Partial<PersonalCaptureAuthorization> = {},
): PersonalCaptureAuthorization {
  return {
    reference: "Acta de revisión de privacidad PROVIAL-2026-11",
    regimes: ["LIVE_OPERATIONAL"],
    recordedByUserId: "018f4a2c-5b6d-7e8f-9012-3456789abcde",
    recordedAt: "2026-12-15T18:00:00.000Z",
    expiresAt: null,
    ...cambios,
  };
}

describe("una autorización registrada abre la puerta sólo dentro de su alcance", () => {
  it("sin autorización, una campaña identificable sigue negándose", () => {
    expect(() =>
      assertPersonalCaptureAllowed({
        regime: "LIVE_OPERATIONAL",
        personalQuestionCount: 13,
        at: AHORA,
      }),
    ).toThrow(PersonalCaptureNotAuthorized);
  });

  it("con la autorización del régimen, se permite", () => {
    expect(() =>
      assertPersonalCaptureAllowed({
        regime: "LIVE_OPERATIONAL",
        personalQuestionCount: 13,
        authorization: autorizacion(),
        at: AHORA,
      }),
    ).not.toThrow();
  });

  it("una autorización de otro régimen no sirve: la negativa sobrevive fuera del alcance", () => {
    expect(() =>
      assertPersonalCaptureAllowed({
        regime: "HISTORICAL_OBSERVED",
        personalQuestionCount: 13,
        authorization: autorizacion(),
        at: AHORA,
      }),
    ).toThrow(PersonalCaptureNotAuthorized);
  });

  it("una autorización caducada no autoriza nada", () => {
    expect(
      authorizesPersonalCapture(
        autorizacion({ expiresAt: "2026-12-15T19:00:00.000Z" }),
        "LIVE_OPERATIONAL",
        AHORA,
      ),
    ).toBe(false);
  });

  it("al borde de la caducidad niega, no permite", () => {
    expect(
      authorizesPersonalCapture(
        autorizacion({ expiresAt: AHORA.toISOString() }),
        "LIVE_OPERATIONAL",
        AHORA,
      ),
    ).toBe(false);
  });

  it("DEMO_SIMULATION no puede figurar en una autorización", () => {
    expect(() =>
      parsePersonalCaptureAuthorization(autorizacion({ regimes: ["DEMO_SIMULATION"] as never })),
    ).toThrow();
  });

  it("una referencia vacía o simbólica no se acepta", () => {
    expect(() => parsePersonalCaptureAuthorization(autorizacion({ reference: "ok" }))).toThrow();
    expect(() => parsePersonalCaptureAuthorization(autorizacion({ reference: "   " }))).toThrow();
  });

  it("un campo que nadie declaró se rechaza, no se ignora", () => {
    expect(() =>
      parsePersonalCaptureAuthorization({ ...autorizacion(), approvedBy: "alguien" }),
    ).toThrow();
  });

  it("un valor guardado que ya no encaja cae en «sin autorización», no en la última forma válida", () => {
    expect(readPersonalCaptureAuthorization({ reference: "Acta antigua sin régimen" })).toBeNull();
    expect(readPersonalCaptureAuthorization(null)).toBeNull();
    expect(readPersonalCaptureAuthorization(undefined)).toBeNull();
  });

  it("una simulación nunca necesita autorización, y la ausencia de preguntas personales tampoco", () => {
    expect(() =>
      assertPersonalCaptureAllowed({ regime: "DEMO_SIMULATION", personalQuestionCount: 13 }),
    ).not.toThrow();
    expect(() =>
      assertPersonalCaptureAllowed({ regime: "LIVE_OPERATIONAL", personalQuestionCount: 0 }),
    ).not.toThrow();
  });

  it("el mensaje de la negativa nombra la clave que podría abrirla, sin declarar conformidad", () => {
    try {
      assertPersonalCaptureAllowed({ regime: "LIVE_OPERATIONAL", personalQuestionCount: 13 });
      expect.unreachable();
    } catch (error) {
      const mensaje = (error as Error).message;
      expect(mensaje).toContain("ADR-057");
      expect(mensaje).toContain("TD-188");
      expect(mensaje).toContain("LIVE_OPERATIONAL");
      for (const prohibida of ["complies", "compliant", "approved", "cumple", "conforme"]) {
        expect(mensaje.toLowerCase()).not.toContain(prohibida);
      }
    }
  });
});

describe("la misma cerradura sobre una entrevista suelta (ADR-057 §4)", () => {
  /*
   * La puerta de la captura suelta y la de la campaña responden a la misma pregunta por dos
   * caminos. Si una autorización abriera una y no la otra, el alcance que §10a autoriza dependería
   * de por dónde entró el técnico, que es precisamente lo que una autorización no decide.
   */
  const vigente: PersonalCaptureAuthorization = {
    reference: "Acta de revisión de privacidad, legal y encargados — 2026-12-20",
    regimes: ["LIVE_OPERATIONAL"],
    recordedByUserId: "018f4b2c-0000-7000-8000-000000000001",
    recordedAt: "2026-12-20T15:00:00.000Z",
    expiresAt: null,
  };

  it("sin autorización rechaza exactamente lo que rechazaba antes", () => {
    expect(() => assertLooseCaptureRegimeAllowed("LIVE_OPERATIONAL")).toThrow(
      /identifiable_capture_not_authorized/,
    );
    expect(() => assertLooseCaptureRegimeAllowed("LIVE_OPERATIONAL", null)).toThrow(
      /identifiable_capture_not_authorized/,
    );
  });

  it("la simulación nunca necesitó autorización y sigue sin necesitarla", () => {
    expect(() => assertLooseCaptureRegimeAllowed("DEMO_SIMULATION")).not.toThrow();
    expect(() => assertLooseCaptureRegimeAllowed("DEMO_SIMULATION", null)).not.toThrow();
  });

  it("con la autorización en vigor admite el régimen que nombra", () => {
    expect(() =>
      assertLooseCaptureRegimeAllowed(
        "LIVE_OPERATIONAL",
        vigente,
        new Date("2026-12-21T10:00:00.000Z"),
      ),
    ).not.toThrow();
  });

  it("una autorización caducada no abre nada", () => {
    expect(() =>
      assertLooseCaptureRegimeAllowed(
        "LIVE_OPERATIONAL",
        { ...vigente, expiresAt: "2026-12-21T00:00:00.000Z" },
        new Date("2026-12-22T10:00:00.000Z"),
      ),
    ).toThrow(/identifiable_capture_not_authorized/);
  });
});
