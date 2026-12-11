import { DEFAULT_LOCALE, type Locale } from "@eia/i18n";

/**
 * The words the loose-capture screens read, in both languages.
 *
 * ## Why this is here and not in `@eia/i18n`
 *
 * It belongs in `@eia/i18n` and it will live there. It is here because this change was built
 * against a frozen boundary — `apps/field/**` — while the shared message catalogues were being
 * edited on another branch in the same wave (`docs(docs): la otra mitad de los mensajes en inglés
 * queda anotada`). Appending twenty-two keys inside `mobile: {` from two branches is a merge
 * conflict in the one file whose job is that every key exists in both languages, and a conflict
 * resolved in a hurry there is how a screen ends up printing `mobile.looseFolio`.
 *
 * So the substance of ADR-029 is kept and its location is not: **both languages are complete**,
 * asserted by `apps/field/test/loose-copy.test.ts` rather than hoped for; a stored value is never
 * rendered, only a label for it; and the reader's locale is resolved once by the surface and passed
 * down, exactly as `useT()` does.
 *
 * **Recorded as TD-156**, with its owner and removal trigger, because a divergence from an ADR
 * belongs in `docs/TECH_DEBT.md` and not only in a comment somebody has to find. In short: fold
 * these keys into `packages/i18n/src/messages/{es-EC,en}.ts` under `mobile.loose*` once the
 * branches editing those catalogues have landed, replace `looseCopy(locale)` with `useT()` in the
 * five screens that call it, and delete this file. Nothing else imports it.
 */
export interface LooseCopy {
  /* Mi trabajo */
  readonly sectionTitle: string;
  readonly sectionEmpty: string;
  readonly sectionEmptyBody: string;
  readonly newCapture: string;
  readonly newCaptureHint: string;
  readonly folio: string;
  readonly noReference: string;
  readonly photographCount: string;
  readonly noPhotographs: string;

  /* Choosing a questionnaire */
  readonly chooseInstrument: string;
  readonly chooseInstrumentBody: string;
  readonly noInstruments: string;
  readonly noInstrumentsBody: string;
  readonly chosen: string;
  readonly openCapture: string;

  /* The capture itself */
  readonly captureTitle: string;
  readonly contextHeading: string;
  readonly contextBody: string;
  readonly placeReference: string;
  readonly communityLabel: string;
  readonly suggestedRoadLabel: string;
  readonly suggestedRoadHelp: string;
  readonly occurredOn: string;
  readonly notes: string;
  readonly takePhotograph: string;
  readonly photographsHeading: string;
  readonly photographKept: string;
  readonly photographDelivered: string;
  readonly nothingToSave: string;
  readonly draftSaved: string;
  readonly submittedOnDevice: string;
  readonly unsupportedImage: string;
  readonly cameraDenied: string;
  readonly readOnly: string;
  readonly declaredRegime: string;
  readonly noDestinationYet: string;

  /* States */
  readonly stateDRAFT: string;
  readonly stateREADY_TO_SYNC: string;
  readonly stateSYNCED: string;
  readonly stateSYNC_ERROR: string;
  readonly stateCONFLICT: string;

  /* Paused synchronisation */
  readonly pausedReauthenticate: string;
  readonly pausedUploadLink: string;
  readonly pausedService: string;
  readonly pausedNoSignal: string;
  readonly resumeSync: string;
}

const ES: LooseCopy = {
  sectionTitle: "Encuestas sueltas",
  sectionEmpty: "Ninguna encuesta suelta todavía",
  sectionEmptyBody:
    "Una encuesta suelta es una entrevista que se levanta antes de que exista el predio al que " +
    "pertenece. Se guarda con su folio y se vincula después, cuando llegue la cartografía.",
  newCapture: "Nueva encuesta sin predio",
  newCaptureHint: "Abrir una entrevista que todavía no tiene predio",
  folio: "Folio",
  noReference: "Sin referencia escrita",
  photographCount: "fotografía(s)",
  noPhotographs: "Ninguna fotografía en esta entrevista todavía.",

  chooseInstrument: "¿Qué ficha se va a llenar?",
  chooseInstrumentBody:
    "Sólo aparecen las fichas publicadas que este proyecto trae en el paquete descargado.",
  noInstruments: "Este proyecto no trae fichas para encuesta suelta",
  noInstrumentsBody:
    "Descargue el trabajo del proyecto con señal. Si después de descargarlo sigue vacío, " +
    "la coordinación todavía no ha publicado ninguna ficha para levantar sin predio.",
  chosen: "Ficha elegida",
  openCapture: "Abrir la entrevista",

  captureTitle: "Encuesta sin predio",
  contextHeading: "¿Dónde y con quién?",
  contextBody:
    "Escriba lo que sepa. Todo es opcional y se puede completar después; nada de esto es el " +
    "nombre de una persona.",
  placeReference: "Lugar de referencia",
  communityLabel: "Comunidad convocada",
  suggestedRoadLabel: "Vía que alguien indicó",
  suggestedRoadHelp:
    "Es una anotación, no una referencia: escribir el nombre de una vía no la crea.",
  occurredOn: "Día de la entrevista",
  notes: "Observaciones",
  takePhotograph: "Tomar fotografía",
  photographsHeading: "Fotografías de esta entrevista",
  photographKept: "En el dispositivo · pendiente de envío",
  photographDelivered: "Entregada al servidor",
  nothingToSave: "No hay cambios que guardar: el borrador ya está en la cola.",
  draftSaved: "Borrador guardado en el dispositivo.",
  submittedOnDevice: "Enviada en el dispositivo · pendiente de sincronización.",
  unsupportedImage:
    "Esta fotografía no está en un formato que el estudio acepte (sólo JPEG y PNG). No se " +
    "guardó y no se cambió su etiqueta: vuelva a tomarla con la cámara del teléfono.",
  cameraDenied: "La cámara no tiene permiso en este teléfono.",
  readOnly: "Esta entrevista ya fue enviada desde el dispositivo y no se puede editar.",
  declaredRegime: "Simulación operativa",
  noDestinationYet: "Sin predio asignado todavía",

  stateDRAFT: "Borrador en el dispositivo",
  stateREADY_TO_SYNC: "Enviada en el dispositivo · pendiente de sincronización",
  stateSYNCED: "Sincronizada",
  stateSYNC_ERROR: "No se pudo enviar",
  stateCONFLICT: "Requiere revisión",

  pausedReauthenticate:
    "La sesión de este teléfono ya no es válida. No se perdió nada: los borradores y las " +
    "fotografías siguen aquí. Vuelva a iniciar sesión con la misma cuenta y sincronice.",
  pausedUploadLink:
    "El permiso de carga de una fotografía caducó. El archivo sigue en el teléfono; se pedirá " +
    "uno nuevo en el siguiente intento.",
  pausedService: "El servidor respondió con un error temporal. Se reintentará.",
  pausedNoSignal:
    "Sin conexión. Lo capturado sigue en el teléfono y se enviará al volver la señal.",
  resumeSync: "Reintentar la sincronización",
};

const EN: LooseCopy = {
  sectionTitle: "Loose surveys",
  sectionEmpty: "No loose survey yet",
  sectionEmptyBody:
    "A loose survey is an interview captured before the parcel it belongs to exists. It is kept " +
    "with its folio and linked later, when the cartography arrives.",
  newCapture: "New survey without a parcel",
  newCaptureHint: "Open an interview that has no parcel yet",
  folio: "Folio",
  noReference: "No written reference",
  photographCount: "photograph(s)",
  noPhotographs: "No photograph on this interview yet.",

  chooseInstrument: "Which sheet is being filled in?",
  chooseInstrumentBody:
    "Only the published sheets this project carries in the downloaded pack are listed.",
  noInstruments: "This project carries no sheet for a loose survey",
  noInstrumentsBody:
    "Download the project's work with a signal. If it is still empty afterwards, the " +
    "coordination has not published any sheet to be captured without a parcel.",
  chosen: "Sheet chosen",
  openCapture: "Open the interview",

  captureTitle: "Survey without a parcel",
  contextHeading: "Where, and with whom?",
  contextBody:
    "Write what you know. All of it is optional and can be completed later; none of it is a " +
    "person's name.",
  placeReference: "Place reference",
  communityLabel: "Community convened",
  suggestedRoadLabel: "Road somebody named",
  suggestedRoadHelp: "A note, not a reference: writing a road's name does not make one exist.",
  occurredOn: "Day of the interview",
  notes: "Observations",
  takePhotograph: "Take a photograph",
  photographsHeading: "Photographs of this interview",
  photographKept: "On the device · pending delivery",
  photographDelivered: "Delivered to the server",
  nothingToSave: "Nothing to save: the draft is already on the queue.",
  draftSaved: "Draft saved on the device.",
  submittedOnDevice: "Submitted on the device · pending synchronisation.",
  unsupportedImage:
    "This photograph is not in a format the study accepts (JPEG and PNG only). It was not " +
    "stored and its label was not changed: take it again with the phone's camera.",
  cameraDenied: "The camera has no permission on this phone.",
  readOnly: "This interview has already been submitted on the device and cannot be edited.",
  declaredRegime: "Operational simulation",
  noDestinationYet: "No parcel assigned yet",

  stateDRAFT: "Draft on the device",
  stateREADY_TO_SYNC: "Submitted on the device · pending synchronisation",
  stateSYNCED: "Synchronised",
  stateSYNC_ERROR: "Could not be sent",
  stateCONFLICT: "Needs review",

  pausedReauthenticate:
    "This phone's session is no longer valid. Nothing was lost: the drafts and the photographs " +
    "are still here. Sign in again with the same account and synchronise.",
  pausedUploadLink:
    "A photograph's upload permission expired. The file is still on the phone; a new one will be " +
    "requested on the next attempt.",
  pausedService: "The server answered with a temporary error. It will be tried again.",
  pausedNoSignal:
    "No connection. What was captured is still on the phone and will be sent when the signal " +
    "returns.",
  resumeSync: "Try synchronising again",
};

const CATALOGUES: Readonly<Record<Locale, LooseCopy>> = { "es-EC": ES, en: EN };

/** The copy for one reader. Unknown locales fall back to Spanish, as `createTranslator` does. */
export function looseCopy(locale: Locale): LooseCopy {
  return CATALOGUES[locale] ?? CATALOGUES[DEFAULT_LOCALE];
}

/** Exposed for the parity test, which is what makes "both languages complete" an assertion. */
export const LOOSE_CATALOGUES = CATALOGUES;
