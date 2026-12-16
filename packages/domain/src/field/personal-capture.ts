import { InvalidInput } from "../core/errors";
import {
  authorizesPersonalCapture,
  type PersonalCaptureAuthorization,
} from "./personal-capture-authorization";

/**
 * La puerta que impide que una entrevista identificable empiece antes de que exista dónde guardarla.
 *
 * `docs/SECURITY.md` §10 dice que las respuestas a preguntas marcadas como personales viven en el
 * esquema `pii` y **nunca** en `app.answer`. **Desde ADR-056 eso está implementado**: el valor de
 * una respuesta a una pregunta personal se escribe en `pii.survey_answer_value`, detrás de
 * `app.pii_access`, y un disparador impide que la tabla general vuelva a contenerlo.
 *
 * Lo que esta puerta sigue guardando, por tanto, **ya no es el destino**. Es la revisión de
 * privacidad, legal y de encargados de §10a, que es una decisión de personas y no una pieza de
 * código: el destino es condición necesaria y no suficiente. Hasta que esa revisión autorice datos
 * reales, una campaña sobre un cuestionario con preguntas personales sólo se activa como
 * simulación. Es una comprobación sobre el *dato*, no sobre la persona, igual que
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
  /**
   * La autorización registrada para este proyecto, si la hay.
   *
   * Ausente —`undefined` o `null`— es el estado ordinario y mantiene la negativa de siempre. Lo que
   * cambia con ADR-057 es que ahora **existe** una forma de decir que sí después de la revisión de
   * §10a, en lugar de que el único movimiento posible fuese borrar esta comprobación del código el
   * día que una brigada sale a campo. La autorización se *registra*, no se juzga: lo que la
   * acompaña es la referencia de una decisión tomada fuera de este sistema.
   */
  readonly authorization?: PersonalCaptureAuthorization | null;
  /** El instante contra el que se mide la caducidad. Explícito para que la prueba lo fije. */
  readonly at?: Date;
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
  if (
    authorizesPersonalCapture(check.authorization ?? null, check.regime, check.at ?? new Date())
  ) {
    return;
  }
  throw new PersonalCaptureNotAuthorized(
    `this questionnaire carries ${check.personalQuestionCount} question(s) marked as personal and ` +
      `the campaign's regime is ${check.regime}. Answers to personal questions now have a ` +
      `destination of their own (pii.survey_answer_value, ADR-056), which is necessary and not ` +
      `sufficient: until the privacy, legal and processor review of SECURITY.md §10a authorises ` +
      `real data, such a campaign may only be activated as DEMO_SIMULATION. An authorisation ` +
      `recorded under ADR-057 opens this gate for the regimes it names; none covering ` +
      `${check.regime} is in force for this project (migration 0084 holds them, and this project ` +
      `has no authorization in force)`,
  );
}

/**
 * Una pregunta personal de opción múltiple no tiene dónde guardar sus selecciones.
 *
 * `app.survey_answer_option` guarda lo que eligió una respuesta `MULTI_CHOICE`, y no hay una
 * contraparte en `pii`: no existe ninguna pregunta personal de ese tipo —las trece de las tres
 * fichas oficiales son texto corto— y construir una segunda tabla protegida para algo que nadie
 * podría probar contra una ficha real sería inventar un destino en lugar de darlo.
 *
 * Así que se niega, y la base de datos lo niega también. Capturar una pregunta así falla en el
 * momento en que se intenta, en vez de escribir las selecciones de una pregunta personal en la
 * tabla general mientras el camino de valor único parece protegido.
 */
export class PersonalAnswerHasNoDestination extends InvalidInput {
  override readonly name = "PersonalAnswerHasNoDestination";
  constructor(questionCode: string) {
    super(
      `personal_answer_has_no_destination: question ${questionCode} is marked as personal and ` +
        `admits several selections; app.survey_answer_option has no protected counterpart and ` +
        `this product will not write a personal question's selections into the general table ` +
        `(TD-137, ADR-056)`,
    );
  }
}
