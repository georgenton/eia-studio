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

  /* The card of one predio, and its three sheets */
  readonly parcelCardHeading: string;
  readonly parcelWithoutCode: string;
  readonly parcelUnidentified: string;
  readonly parcelUnidentifiedBody: string;
  readonly locateParcel: string;
  readonly sheetsHeading: string;
  readonly showSheets: string;
  readonly hideSheets: string;
  readonly sheetUnnamed: string;
  readonly actionSTART: string;
  readonly actionCONTINUE: string;
  readonly actionREVIEW: string;
  readonly actionOPEN: string;
  readonly sheetStateNOT_STARTED: string;
  readonly sheetStateDRAFT: string;
  readonly sheetStateREADY_TO_SYNC: string;
  readonly sheetStateSYNCED: string;
  readonly sheetStateNEEDS_ATTENTION: string;
  /**
   * Why a sheet needs a person, one sentence per reason (TD-187).
   *
   * The word *Requiere atención* was standing in for four different situations whose answers
   * differ, and the screen offered none of them. Each sentence says what happened and what to do;
   * `DRAFT_ON_ANOTHER_DEVICE` says expressly that the sheet must be captured again, because the
   * answers are on the other phone and this product never moves a draft between devices.
   */
  readonly attentionASSIGNMENT_REVOKED: string;
  /** The project's captures are real and this build declared a simulation (TD-189). */
  readonly regimeNeedsNewerApp: string;
  /** The project's captures are simulated and this phone declared otherwise (TD-189). */
  readonly regimeNotAuthorizedHere: string;
  readonly attentionDRAFT_ON_ANOTHER_DEVICE: string;
  readonly attentionSUBMITTED_WHILE_DRAFTING: string;
  readonly attentionUNCLASSIFIED_LOCAL_STATE: string;
  readonly owedNone: string;
  readonly owedSome: string;
  readonly owedDrafts: string;
  readonly sheetRevisit: string;
  readonly sheetRevoked: string;
  /**
   * The card's own summary, one word per state, singular and plural.
   *
   * Ten keys rather than one sentence with a number in it, because *1 enviada · 2 disponibles* is
   * what a predio with one delivered sheet actually is, and the single word the card used to show
   * — the worst state of the three — read *Sin iniciar* over a form somebody had already filled
   * in. Two forms per state because Spanish has two and *2 enviada* is not Spanish.
   */
  readonly summaryOneNOT_STARTED: string;
  readonly summaryManyNOT_STARTED: string;
  readonly summaryOneDRAFT: string;
  readonly summaryManyDRAFT: string;
  readonly summaryOneREADY_TO_SYNC: string;
  readonly summaryManyREADY_TO_SYNC: string;
  readonly summaryOneSYNCED: string;
  readonly summaryManySYNCED: string;
  readonly summaryOneNEEDS_ATTENTION: string;
  readonly summaryManyNEEDS_ATTENTION: string;

  /* A sheet the **server** already holds, captured somewhere other than this phone */
  readonly sheetDeliveredElsewhere: string;
  readonly sheetStartedElsewhere: string;
  readonly responseOnServer: string;
  readonly sheetOfficialTitle: string;

  /* Why a new capture is not offered (`core/capture-guard.ts`) */
  readonly captureRevoked: string;
  readonly captureAlreadySubmitted: string;
  readonly captureElsewhere: string;

  /* What this phone holds, against what the server confirmed (`core/work-scope.ts`) */
  readonly deviceVsServerHeading: string;
  readonly deviceVsServerBody: string;
  readonly deviceStillHas: string;
  readonly serverClearingNote: string;
  readonly setAsideCount: string;
  readonly setAsideBody: string;
  readonly setAsideKeptPrivate: string;

  /* A photograph whose acknowledgement did not match (`core/media-ack.ts`) */
  readonly photographHeld: string;
  readonly ackObjectUnknown: string;
  readonly ackObjectMismatch: string;
  readonly ackLocalIdMismatch: string;
  readonly ackHolderMismatch: string;
  readonly ackDigestMismatch: string;
  readonly ackNotAcknowledged: string;

  /* Starting a visit before the position is known */
  readonly visitSavedWaitingLocation: string;
  readonly visitLocationDenied: string;
  readonly visitLocationUnavailable: string;
  readonly visitLocationCaptured: string;
  readonly visitLocationSimulated: string;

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

  parcelCardHeading: "Predio",
  parcelWithoutCode: "Predio sin código",
  parcelUnidentified: "Predio sin identificar en este teléfono",
  parcelUnidentifiedBody:
    "Este trabajo se descargó con una versión anterior de la aplicación, que no guardaba el " +
    "identificador del predio. Nada se perdió: los borradores, las respuestas y las fotografías " +
    "siguen aquí. Pulse «Actualizar trabajo» con señal y la ficha volverá a su predio.",
  locateParcel: "Ubicar predio",
  sheetsHeading: "Fichas de este predio",
  showSheets: "Ver fichas",
  hideSheets: "Ocultar fichas",
  sheetUnnamed: "Ficha sin nombre en el paquete",
  actionSTART: "Iniciar",
  actionCONTINUE: "Continuar borrador",
  actionREVIEW: "Revisar",
  actionOPEN: "Ver ficha",
  sheetStateNOT_STARTED: "Sin iniciar",
  sheetStateDRAFT: "Borrador",
  sheetStateREADY_TO_SYNC: "Por sincronizar",
  sheetStateSYNCED: "Enviada",
  sheetStateNEEDS_ATTENTION: "Requiere atención",
  attentionASSIGNMENT_REVOKED:
    "Coordinación retiró esta ficha de tu trabajo. Lo que ya capturaste se conserva en el estudio; " +
    "no la sigas aquí y avisa a coordinación.",
  regimeNeedsNewerApp:
    "El servidor no aceptó esta captura porque este proyecto ya registra entrevistas reales y esta " +
    "versión de la aplicación sólo sabe declarar simulación. Tu trabajo no se perdió: queda aquí " +
    "tal cual. Actualiza la aplicación a la versión que te indique coordinación y vuelve a " +
    "sincronizar.",
  regimeNotAuthorizedHere:
    "El servidor no aceptó esta captura porque en este proyecto no hay una autorización vigente " +
    "para entrevistas reales, o la que había venció. Tu trabajo no se perdió: queda aquí tal cual. " +
    "Avisa a coordinación y vuelve a sincronizar cuando te confirmen.",
  attentionDRAFT_ON_ANOTHER_DEVICE:
    "Otro teléfono empezó esta ficha y no la envió. Sus respuestas están en ese aparato y no " +
    "pasan de un teléfono a otro: para terminarla hay que levantarla de nuevo aquí, sobre la " +
    "versión vigente, o terminarla en el aparato donde se empezó.",
  attentionSUBMITTED_WHILE_DRAFTING:
    "El estudio ya tiene una ficha enviada de este predio y en este teléfono hay un borrador. No " +
    "se pisa ninguna de las dos: cuál cuenta lo decide coordinación con una corrección.",
  attentionUNCLASSIFIED_LOCAL_STATE:
    "Este teléfono no puede clasificar esta ficha. No borres nada: abre Ajustes · Diagnóstico y " +
    "pásale a coordinación lo que ahí aparece.",
  owedNone: "Nada pendiente de envío",
  owedSome: "ficha(s) terminada(s) por enviar",
  owedDrafts: "ficha(s) por completar aquí",
  sheetRevisit: "Revisita de corrección",
  sheetRevoked: "La coordinación retiró esta asignación",

  summaryOneNOT_STARTED: "disponible",
  summaryManyNOT_STARTED: "disponibles",
  summaryOneDRAFT: "en borrador",
  summaryManyDRAFT: "en borrador",
  summaryOneREADY_TO_SYNC: "por sincronizar",
  summaryManyREADY_TO_SYNC: "por sincronizar",
  summaryOneSYNCED: "enviada",
  summaryManySYNCED: "enviadas",
  summaryOneNEEDS_ATTENTION: "requiere atención",
  summaryManyNEEDS_ATTENTION: "requieren atención",

  sheetDeliveredElsewhere: "Enviada desde otro dispositivo",
  sheetStartedElsewhere: "Empezada en otro dispositivo",
  responseOnServer:
    "La respuesta está en el servidor. Este teléfono no la trae: ver que fue enviada no es ver " +
    "lo que contestó el hogar.",
  sheetOfficialTitle: "Título de la ficha, como lo entregó la consultoría",

  captureRevoked:
    "La coordinación retiró esta asignación. No se inicia una visita nueva; lo que ya se capturó " +
    "sigue en el teléfono y una persona lo revisa.",
  captureAlreadySubmitted:
    "Esta ficha ya fue enviada al servidor. No se inicia otra visita ni se toman fotografías de " +
    "una visita nueva. Si hay algo que corregir, la coordinación pide una revisita.",
  captureElsewhere:
    "Esta ficha se empezó en otro dispositivo y el servidor la tiene abierta. Este teléfono no " +
    "trae esas respuestas, así que no se inicia una visita nueva aquí.",

  deviceVsServerHeading: "Este teléfono y el servidor",
  deviceVsServerBody:
    "Son dos cuentas distintas y no se mezclan: lo que este teléfono todavía tiene, y lo que el " +
    "servidor confirmó haber recibido.",
  /*
   * **Lo que este teléfono todavía tiene sin cerrar**, que no es lo mismo que *lo que el servidor
   * no ha recibido*. La cuenta incluye un borrador guardado — y un borrador se sincroniza: el
   * servidor lo tiene como `IN_PROGRESS` en cuanto hay señal. Decir de él «sin confirmación del
   * servidor» era falso, y lo decía justo encima de *Nada pendiente. Todo lo capturado está en el
   * servidor*: dos frases que se contradicen en la misma pantalla, al final de una jornada, a
   * quien necesita saber si puede irse. Observado el 14 de diciembre de 2026 en el ensayo del
   * APK 17.
   */
  deviceStillHas:
    "elemento(s) que este teléfono todavía tiene sin cerrar: en cola, en borrador o esperando a " +
    "una persona",
  serverClearingNote:
    "Si en el servidor se borran datos, este teléfono no se borra solo. Lo capturado aquí sigue " +
    "aquí hasta que el teléfono se conecte y una persona decida qué hacer con ello.",
  setAsideCount: "elemento(s) guardado(s) aparte en este teléfono",
  setAsideBody:
    "El servidor ya no es la misma base de datos con la que se descargó este trabajo. Lo que no " +
    "se había entregado se guardó aparte aquí, sin enviarse a ninguna parte, y no se reenvía a la " +
    "base nueva: las fichas que nombra ya no existen allí.",
  setAsideKeptPrivate: "Se queda en este teléfono. No se envía ni se publica en ningún lugar.",

  photographHeld:
    "La fotografía sigue en el teléfono: el servidor no confirmó exactamente este archivo.",
  ackObjectUnknown: "todavía no hay un objeto subido que confirmar",
  ackObjectMismatch: "la confirmación nombra otro archivo subido",
  ackLocalIdMismatch: "la confirmación nombra otra fotografía",
  ackHolderMismatch: "la confirmación nombra otra visita o otro folio",
  ackDigestMismatch: "el archivo del teléfono ya no es el que se subió",
  ackNotAcknowledged: "el servidor no dijo que la tenga",

  visitSavedWaitingLocation:
    "Visita guardada en el teléfono. Se está consultando la ubicación; la ficha ya se puede llenar.",
  visitLocationDenied: "Sin ubicación: el teléfono no dio permiso. La visita quedó registrada.",
  visitLocationUnavailable:
    "Sin ubicación: no se obtuvo posición. La visita quedó registrada con ese dato en blanco.",
  visitLocationCaptured: "Ubicación del técnico registrada.",
  visitLocationSimulated:
    "Ubicación simulada por el sistema operativo (emulador o posición falsa). Se registra como " +
    "simulada, no como medición.",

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

  parcelCardHeading: "Parcel",
  parcelWithoutCode: "Parcel with no code",
  parcelUnidentifiedBody:
    "This work was downloaded by an earlier version of the application, which did not store the " +
    "parcel's identifier. Nothing was lost: the drafts, the answers and the photographs are " +
    "still here. Press “Refresh work” with a signal and the sheet returns to its parcel.",
  parcelUnidentified: "Parcel this phone cannot identify",
  locateParcel: "Locate parcel",
  sheetsHeading: "Sheets for this parcel",
  showSheets: "Show sheets",
  hideSheets: "Hide sheets",
  sheetUnnamed: "Sheet unnamed in the pack",
  actionSTART: "Start",
  actionCONTINUE: "Continue draft",
  actionREVIEW: "Review",
  actionOPEN: "Open sheet",
  sheetStateNOT_STARTED: "Not started",
  sheetStateDRAFT: "Draft",
  sheetStateREADY_TO_SYNC: "Pending synchronisation",
  sheetStateSYNCED: "Submitted",
  sheetStateNEEDS_ATTENTION: "Needs attention",
  attentionASSIGNMENT_REVOKED:
    "Coordination withdrew this sheet from your work. What you captured is kept in the study; do " +
    "not continue it here, and tell coordination.",
  regimeNeedsNewerApp:
    "The server did not accept this capture: this project already records real interviews and this " +
    "version of the application can only declare a simulation. Your work was not lost — it stays " +
    "here as it is. Update the application to the version coordination gives you and sync again.",
  regimeNotAuthorizedHere:
    "The server did not accept this capture: this project has no authorization in force for real " +
    "interviews, or the one it had has expired. Your work was not lost — it stays here as it is. " +
    "Tell coordination and sync again once they confirm.",
  attentionDRAFT_ON_ANOTHER_DEVICE:
    "Another phone started this sheet and did not submit it. Its answers are on that device and " +
    "do not move between phones: to finish it, capture it again here against the version in " +
    "force, or finish it on the device where it was started.",
  attentionSUBMITTED_WHILE_DRAFTING:
    "The study already holds a submitted sheet for this parcel and this phone holds a draft. " +
    "Neither is overwritten: which one counts is for coordination to settle with a correction.",
  attentionUNCLASSIFIED_LOCAL_STATE:
    "This phone cannot classify this sheet. Delete nothing: open Settings · Diagnostics and pass " +
    "coordination what it shows.",
  owedNone: "Nothing pending delivery",
  owedSome: "finished sheet(s) to send",
  owedDrafts: "sheet(s) to finish here",
  sheetRevisit: "Correction revisit",
  sheetRevoked: "The coordination withdrew this assignment",

  summaryOneNOT_STARTED: "available",
  summaryManyNOT_STARTED: "available",
  summaryOneDRAFT: "in draft",
  summaryManyDRAFT: "in draft",
  summaryOneREADY_TO_SYNC: "pending synchronisation",
  summaryManyREADY_TO_SYNC: "pending synchronisation",
  summaryOneSYNCED: "submitted",
  summaryManySYNCED: "submitted",
  summaryOneNEEDS_ATTENTION: "needs attention",
  summaryManyNEEDS_ATTENTION: "need attention",

  sheetDeliveredElsewhere: "Submitted from another device",
  sheetStartedElsewhere: "Started on another device",
  responseOnServer:
    "The response is on the server. This phone does not carry it: seeing that it was submitted " +
    "is not seeing what the household answered.",
  sheetOfficialTitle: "The sheet's title, as the consultancy delivered it",

  captureRevoked:
    "The coordination withdrew this assignment. No new visit is started; what was already " +
    "captured stays on the phone and a person reviews it.",
  captureAlreadySubmitted:
    "This sheet has already been submitted to the server. No second visit is started and no " +
    "photograph is taken as a new visit. If something needs correcting, the coordination asks " +
    "for a revisit.",
  captureElsewhere:
    "This sheet was started on another device and the server holds it open. This phone does not " +
    "carry those answers, so no new visit is started here.",

  deviceVsServerHeading: "This phone and the server",
  deviceVsServerBody:
    "Two different counts, never merged: what this phone still holds, and what the server " +
    "confirmed it received.",
  deviceStillHas:
    "item(s) this phone still holds unfinished: queued, in draft, or waiting for a person",
  serverClearingNote:
    "If data is cleared on the server, this phone does not clear itself. What was captured here " +
    "stays here until the phone connects and a person decides what to do with it.",
  setAsideCount: "item(s) set aside on this phone",
  setAsideBody:
    "The server is no longer the same database this work was downloaded from. What had not been " +
    "delivered was set aside here, sent nowhere, and is not re-sent to the new database: the " +
    "sheets it names no longer exist there.",
  setAsideKeptPrivate: "It stays on this phone. It is not sent or published anywhere.",

  photographHeld:
    "The photograph is still on the phone: the server did not confirm exactly this file.",
  ackObjectUnknown: "there is no uploaded object to confirm yet",
  ackObjectMismatch: "the acknowledgement names a different uploaded file",
  ackLocalIdMismatch: "the acknowledgement names a different photograph",
  ackHolderMismatch: "the acknowledgement names a different visit or folio",
  ackDigestMismatch: "the file on the phone is no longer the one that was uploaded",
  ackNotAcknowledged: "the server did not say it holds it",

  visitSavedWaitingLocation:
    "Visit saved on the phone. The location is being requested; the sheet can be filled in now.",
  visitLocationDenied: "No location: the phone gave no permission. The visit was recorded.",
  visitLocationUnavailable:
    "No location: no position was obtained. The visit was recorded with that field blank.",
  visitLocationCaptured: "The technician's location was recorded.",
  visitLocationSimulated:
    "Position simulated by the operating system (an emulator or a mock provider). It is recorded " +
    "as simulated, not as a measurement.",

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

/**
 * The sentence a technician reads when the **regime** was the reason the server refused (TD-189).
 *
 * The server's own message is engineering prose in English with a code at the front — written for
 * whoever reads a log, which is right, and unreadable for somebody holding a phone beside a road.
 * This turns the two codes that can reach a device into a sentence that says what happened, that
 * the work is still here, and what to do next.
 *
 * `null` for anything else, so every other refusal keeps arriving in the server's own words rather
 * than being flattened into a guess. Matching on the code and not on the prose: the prose is
 * documentation and may be reworded, the code is the contract.
 */
export function regimeRefusalCopy(locale: Locale, serverMessage: string | null): string | null {
  if (serverMessage === null) return null;
  const copy = looseCopy(locale);
  if (serverMessage.includes("declared_regime_disagrees_with_project")) {
    return copy.regimeNeedsNewerApp;
  }
  if (serverMessage.includes("identifiable_capture_not_authorized")) {
    return copy.regimeNotAuthorizedHere;
  }
  return null;
}

/** Exposed for the parity test, which is what makes "both languages complete" an assertion. */
export const LOOSE_CATALOGUES = CATALOGUES;
