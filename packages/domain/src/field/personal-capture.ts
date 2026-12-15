import { InvalidInput } from "../core/errors";

/**
 * La puerta que impide que una entrevista identificable empiece antes de que exista dónde guardarla.
 *
 * `docs/SECURITY.md` §10 dice que las respuestas a preguntas marcadas como personales viven en el
 * esquema `pii` y **nunca** en `app.answer`. Eso está escrito y no implementado (TD-137): el
 * importador marca `sensitivity = PERSONAL` y el producto escribe la respuesta en
 * `app.survey_answer` como cualquier otra, así que hoy la marca es una etiqueta y no un destino.
 *
 * Mientras eso siga así, lo único que esta comprobación puede hacer honestamente es **no dejar que
 * la captura real empiece**. Es una comprobación sobre el *dato*, no sobre la persona, igual que
 * `assertAiProcessingAllowed`: un coordinador con todos los permisos no puede activar una campaña
 * identificable, porque la pregunta no es «¿puede esta persona actuar?» sino «¿tiene este dato
 * dónde ir?».
 *
 * Y es una negativa, no un filtro. No se capturan las preguntas no personales y se omiten las otras:
 * una ficha a la que le faltan el nombre y la cédula no es la ficha de la consultora, y entregar
 * media ficha creyendo que está completa es peor que no empezar.
 *
 * Esconder el botón no es el control. La activación llama a esto, y la prueba de integración
 * comprueba que la campaña sigue en borrador después del intento.
 */
export class PersonalCaptureNotAuthorized extends InvalidInput {
  override readonly name = "PersonalCaptureNotAuthorized";
  constructor(reason: string) {
    super(`personal_capture_not_authorized: ${reason}`);
  }
}

export interface PersonalCaptureCheck {
  /** El régimen de la campaña, leído de su registro de origen. */
  readonly regime: string;
  /** Cuántas preguntas del cuestionario llevan `PERSONAL` o `SENSITIVE`. */
  readonly personalQuestionCount: number;
}

/**
 * Lanza si una campaña sobre un cuestionario con preguntas personales no es una simulación.
 *
 * Un cuestionario sin preguntas personales se activa en cualquier régimen: ésta es la puerta de los
 * datos de un hogar, no una traba a la operación.
 */
export function assertPersonalCaptureAllowed(check: PersonalCaptureCheck): void {
  if (check.personalQuestionCount === 0) return;
  if (check.regime === "DEMO_SIMULATION") return;
  throw new PersonalCaptureNotAuthorized(
    `this questionnaire carries ${check.personalQuestionCount} question(s) marked as personal and ` +
      `the campaign's regime is ${check.regime}. Until answers to personal questions have a ` +
      `destination of their own (SECURITY.md §10, TD-137) and the privacy review of §10a ` +
      `authorises real data, such a campaign may only be activated as DEMO_SIMULATION`,
  );
}
