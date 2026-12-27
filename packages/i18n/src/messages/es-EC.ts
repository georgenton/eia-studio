/**
 * The product's words, in the language it was designed in.
 *
 * ## Why this file is the source of truth
 *
 * `Messages` is derived from this object, so every other catalogue is type-checked against it and a
 * key added here and forgotten elsewhere does not compile. Spanish is first because the copy was
 * written for a consultancy in Ecuador and the English is a rendering of it — not the other way
 * round, which is how a product ends up sounding translated in the language its users speak.
 *
 * ## What belongs here, and what does not
 *
 * Here: everything a person reads on a screen. Labels, states, empty states, errors, help text,
 * the words for stored values (ADR-025's rule — *a stored value is never rendered; a label for it
 * is*).
 *
 * Not here: project source data. A document delivered in Spanish stays Spanish, a management plan's
 * measures are quoted in the words the study used, and a parcel code is a code.
 */
export const messages = {
  common: {
    missing: "—",
    empty: "—",
    yes: "Sí",
    no: "No",
    save: "Guardar",
    cancel: "Cancelar",
    close: "Cerrar",
    back: "Volver",
    open: "Abrir",
    search: "Buscar",
    filter: "Filtrar",
    all: "Todos",
    none: "Ninguno",
    loading: "Cargando…",
    retry: "Reintentar",
    of: "de",
    version: "Versión",
    date: "Fecha",
    status: "Estado",
    actions: "Acciones",
    dayOne: "{count} día",
    dayOther: "{count} días",
    required: "Obligatorio",
    optional: "Opcional",
  },
  locale: {
    label: "Idioma",
    hint: "Cambia el idioma de la interfaz. No traduce los documentos del proyecto.",
    changed: "Idioma cambiado a {language}.",
  },
  auth: {
    title: "EIA Studio",
    subtitle: "Plataforma de estudios de impacto ambiental y social",
    email: "Correo institucional",
    password: "Contraseña",
    signIn: "Entrar",
    signInTitle: "Entrar al workspace",
    signInSubtitle:
      "Estudios de impacto ambiental y social, con trazabilidad de extremo a extremo.",
    signUpDisabled:
      "El registro público está deshabilitado. Las cuentas se aprovisionan de forma explícita por la organización.",
    provenancePromise:
      "Toda cifra publicada conserva su cadena de procedencia hasta el registro de campo.",
    signingIn: "Entrando…",
    accountMenu: "Cuenta de {name}",
    signOut: "Cerrar sesión",
    signingOut: "Cerrando sesión…",
    signOutFailed: "No pudimos cerrar la sesión. Inténtalo de nuevo.",
    signedInAs: "Sesión iniciada como {role}.",
    roleSwitchHint:
      "Para revisar el producto con otro rol, cierra sesión e inicia con la identidad correspondiente.",
    failed: "No pudimos iniciar sesión. Revisa el correo y la contraseña.",
  },
  shell: {
    organisation: "Organización",
    activeProject: "Proyecto activo",
    workspace: "Espacio de trabajo",
    portfolio: "Cartera de proyectos",
    tenantSettings: "Configuración de la organización",
    comingSoon: "PRÓXIMAMENTE",
    skipToContent: "Saltar al contenido",
    mainNavigation: "Navegación principal",
    user: "Usuario",
    noMembershipTitle: "Todavía no perteneces a ninguna organización",
    noMembershipBody:
      "Las membresías las crea un Owner o un Admin de la organización. Pide acceso a quien administra tu espacio de trabajo.",
    chooseOrganisation: "Selecciona la organización con la que quieres trabajar.",
    organisations: "Organizaciones",
    breadcrumb: "Ruta de navegación",
    noOrganisations: "Sin organizaciones",
    noProjectSelected: "Sin proyecto seleccionado",
  },
  surface: {
    commandCenter: "Centro de control",
    gis: "Cartografía y predios",
    field: "Trabajo de campo",
    social: "Análisis social",
    quality: "Control de consistencia",
    pgas: "Plan de Manejo",
    documents: "Documentos",
    reports: "Informes",
    portal: "Portal del cliente",
    intake: "Preparar proyecto",
  },
  systemState: {
    permissionDeniedTitle: "No tienes acceso a esta sección",
    permissionDeniedBody: "Tu rol {role} no incluye {restricted}.",
    restrictedFallback: "esta sección",
    permissionDeniedBody2: "Solicita acceso al coordinador del proyecto.",
    currentRole: "actual",
    notImplementedTitle: "Módulo todavía no disponible",
    notImplementedTitleWith: "{label}: la implementación aún no está disponible",
    notImplementedBody:
      "El módulo está habilitado para este proyecto. Su superficie llega en {phase}; todavía no hay datos ni acciones disponibles aquí, y no se muestran cifras de demostración en su lugar.",
    notImplementedLaterPhase: "una fase posterior",
    backToCommandCenter: "Volver al centro de control",
    noProjectTitle: "Selecciona un proyecto para continuar",
    noProjectBody:
      "Las secciones de cartografía, campo y análisis siempre operan sobre un proyecto.",
    goToPortfolio: "Ir a la cartera de proyectos",
    emptyTitle: "Sin información",
    errorTitle: "Algo falló",
    errorBody: "No se perdió ningún dato. Referencia {reference}.",
    offline: "Sin conexión",
    online: "Con conexión",
  },
  field: {
    /*
     * Corregir una respuesta enviada (ADR-038). El vocabulario evita una palabra en todo el flujo:
     * nada se «edita» y nada se «elimina». Una respuesta enviada se conserva; lo que cambia es cuál
     * de ellas es la vigente para el análisis.
     */
    /*
     * Contestada, y quien lee no puede ver el valor (TD-183, ADR-056). No es «sin contestar» y
     * no es un valor en blanco: es la tercera cosa, y hasta ahora la ficha sólo tenía dos.
     */
    answer: {
      reserved: "Contestada. El valor es reservado y tu rol no lo muestra.",
    },
    requestCorrection: "Solicitar corrección",
    correctionRequested: "Corrección solicitada",
    correctionReason: "¿Qué hay que corregir?",
    correctionReasonHint:
      "Se muestra al técnico que hará la revisita y queda en el historial de la respuesta. No escribas aquí el dato corregido: se captura en campo.",
    correctionAssignee: "Quién la levanta",
    correctionAssigneeSame: "El mismo técnico de la respuesta original",
    correctionSubmit: "Solicitar",
    correctionSubmitting: "Solicitando…",
    correctionDone: "Corrección solicitada. Se creó una revisita para el técnico.",
    correctionCancel: "Cancelar la solicitud",
    correctionCancelled:
      "Solicitud cancelada. La respuesta original sigue siendo la vigente para el análisis.",
    correctionPendingNotice:
      "Hay una corrección solicitada y todavía sin levantar. Mientras tanto, la respuesta que se muestra abajo sigue siendo la vigente para el análisis.",
    lineageTitle: "Historial de la respuesta",
    lineageNote:
      "Ninguna respuesta se modifica. Una corrección es una captura nueva que sustituye a la anterior para el análisis actual; la anterior se conserva íntegra, con su técnico y su fecha.",
    lineageOriginal: "Envío original",
    lineageCorrection: "Corrección {n}",
    lineageEffective: "Vigente para análisis",
    lineageSuperseded: "Sustituida",
    lineageBy: "Levantada por {name}",
    lineageRequestedBy: "Solicitada por {name}",
    lineageUnknownPerson: "Sin nombre registrado",
    correctionsOpen: "{count} corrección(es) pendiente(s)",
    correctionsNone: "Sin correcciones pendientes",
    currentOperation: "Operativo actual",
    previousOperation: "Operativo anterior",
    preparedOperation: "Operativo preparado",
    viewProvenance: "Ver origen",
    fromDate: " · desde {date}",
    targetDate: " · meta {date}",
    closedOperationNote:
      "Operativo cerrado. Se conserva completo — sus asignaciones, visitas y fichas enviadas siguen aquí — y no cuenta en el avance ni en las cifras del operativo actual.",
    draftOperationNote:
      "Todavía en preparación: aún no se ha activado, así que no se descarga como trabajo asignado y sus cifras están en cero porque nadie ha salido a campo con él.",
    sharedInstrumentNote:
      "Hay otro operativo abierto con esta misma ficha. Antes de activar, confirma cuál de los dos es el del estudio.",
    captureChannel: "Canal de captura",
    offlineCapture: "Captura offline",
    channelSupportsOffline: "El canal declara soporte offline.",
    channelOnlineOnly: "El canal web requiere conexión al enviar; no hay cola offline.",
    campaignProgress: "Avance de la campaña",
    submittedOf: "{submitted} / {total} enviadas",
    assigned: "Asignadas",
    pending: "Pendientes",
    inProgress: "En curso",
    completed: "Completadas",
    submitted: "Enviadas",
    noCampaignsTitle: "Todavía no hay campañas de campo",
    noCampaignsBody:
      "Una campaña conecta un cuestionario publicado con las asignaciones de campo. Hasta que exista una, no hay avance que mostrar: esta superficie no inventa cifras.",
    showPreviousOne: "Ver el operativo anterior",
    showPreviousMany: "Ver los {count} operativos anteriores",
    closedOperationsNote:
      "Operativos cerrados. Se conservan completos — sus asignaciones, visitas y fichas enviadas siguen aquí — y no cuentan en el avance ni en las cifras del operativo actual.",
    workloadTitle: "Carga por técnico",
    noAssignments: "Todavía no hay asignaciones repartidas.",
    workloadCaption:
      "Asignaciones por técnico. Son recuentos: esta vista no muestra respuestas individuales.",
    technician: "Técnico",
    workloadFootnote:
      "Recuentos de trabajo, no respuestas. Abrir una ficha concreta requiere el permiso de lectura de respuestas individuales, que no todos los roles tienen.",
    myWorkTitle: "Mi trabajo",
    myWorkEmpty: "No tienes predios asignados en este proyecto.",
    myWorkEmptyNote:
      "No tienes asignaciones en campañas activas. Cuando el coordinador te asigne predios, aparecerán aquí.",
    /* ---- Un predio, una tarjeta, sus fichas dentro (ADR-046) ---- */
    /*
     * Frases contadas: una clave para uno y otra para el resto, que es como se escriben en este
     * catálogo (`common.dayOne`). Se componen con « · » en la pantalla en lugar de existir como
     * una frase entera por combinación: tres cuentas en una línea serían ocho frases.
     */
    myWorkParcelsOne: "{count} predio",
    myWorkParcelsOther: "{count} predios",
    myWorkFichasOne: "{count} ficha",
    myWorkFichasOther: "{count} fichas",
    myWorkPendingParcelsOne: "{count} predio por completar",
    myWorkPendingParcelsOther: "{count} predios por completar",
    myWorkToSendOne: "{count} por enviar",
    myWorkToSendOther: "{count} por enviar",
    myWorkParcelWithoutCode: "Predio sin código",
    /*
     * El nombre accesible de cada ficha. En la pantalla la fila dice el instrumento y su
     * estado, y el código está una vez arriba de la tarjeta; pero un enlace cuyo nombre es
     * «Iniciar» no dice de qué predio es, y en una lista de cuatro tarjetas eso es una
     * entrevista en la casa equivocada. Va oculto a la vista y presente para el lector de
     * pantalla y para quien navega por enlaces.
     */
    myWorkFichaOfParcel: "Predio {code}",
    viewSubmittedForm: "Ver ficha enviada",
    continueForm: "Continuar ficha",
    continueVisit: "Continuar visita",
    formLine: "Ficha: {status}",
    parcel: "Predio",
    openAssignment: "Abrir",
    locationOutcome: "Ubicación",
    startVisit: "Iniciar visita",
    surveyTitle: "Ficha de campo",
    visit: "Visita",
    visitLocationHint:
      "Al iniciar la visita se pedirá tu ubicación. Puedes continuar sin ella: la ficha no queda bloqueada.",
    startingVisit: "Iniciando…",
    visitCompleted: "Completada",
    visitInProgress: "En curso",
    submittedNote:
      "Esta ficha fue enviada y no se edita. Corregirla es solicitar una captura nueva, que queda registrada con su motivo y su responsable (ADR-038).",
    saved: "Guardado.",
    backToMyWork: "Volver a mi trabajo",
    saveDraft: "Guardar borrador",
    submitting: "Enviando…",
    submitForm: "Enviar ficha",
    questionCount: "{count} preguntas",
    draftSaved: "Borrador guardado.",
    draftSavedWithRejected:
      "Borrador guardado, pero {count} respuesta(s) no se guardaron porque no se pueden leer como la pregunta pide: {codes}. Lo tecleado sigue en pantalla: corrígelo y vuelve a guardar.",
    sheetSent: "Ficha enviada.",
    sheetAlreadySent: "Esta ficha ya estaba enviada.",
    answerNotValid:
      "La respuesta a «{code}» no tiene el formato que la pregunta pide. Corrígela y vuelve a intentarlo.",
    /* ---- Qué falta, pregunta por pregunta (Bloque 4 del encargo de campo) ---- */
    issue: {
      required: "Falta responder esta pregunta.",
      required_blank: "Escribe una respuesta: lo que hay son sólo espacios.",
      required_choice: "Selecciona al menos una opción.",
      expected_text: "Esta pregunta espera texto.",
      expected_number: "Escribe un número.",
      expected_integer: "Escribe un número entero, sin decimales (escribiste {value}).",
      expected_date: "«{value}» no es una fecha real. Elige el día en el calendario.",
      expected_option: "Elige una de las opciones de la ficha.",
      unknown_option: "«{option}» no es una opción de esta versión del cuestionario.",
      duplicate_option: "«{option}» está seleccionada dos veces.",
      exclusive_option: "Selecciona «{option}» sola o elige las otras opciones.",
      pair_incomplete: "Esta pregunta y «{partner}» se responden juntas: completa la que falta.",
      too_long: "La respuesta supera el máximo de {max} caracteres (tiene {length}).",
      below_min: "El valor mínimo de esta pregunta es {min}.",
      above_max: "El valor máximo de esta pregunta es {max}.",
      before_min_date: "La fecha no puede ser anterior al {min}.",
      after_max_date: "La fecha no puede ser posterior al {max}.",
      future_date: "La fecha no puede ser posterior a hoy ({today}).",
      identifier_not_digits:
        "Escribe sólo dígitos, sin puntos ni guiones. Los ceros iniciales se conservan.",
      phone_not_digits: "Escribe el teléfono con dígitos; se admiten espacios, + y guiones.",
      chainage_not_abscissa:
        "Escribe la abscisa con su notación, por ejemplo 2+840. No la conviertas en un número suelto.",
      catalog_unknown_code: "Esa opción no está en el catálogo oficial.",
      catalog_parent_missing: "Elige primero {parent}.",
      catalog_parent_mismatch: "Esta opción no pertenece a {parent}. Vuelve a elegirla.",
      unknown_question: "Esta pregunta ya no existe en la versión vigente del cuestionario.",
      evaluation_answer_missing:
        "Esta ficha todavía no registra nada observado en la visita. Responde al menos una " +
        "pregunta de la evaluación; «NO» y un cero también son respuestas.",
    },
    /* ---- El resumen al enviar ---- */
    review: {
      one: "Hay 1 campo por revisar",
      many: "Hay {count} campos por revisar",
      lead: "La ficha y todas sus respuestas se conservan. Toca cada punto para ir a la pregunta.",
      goTo: "Ir a la pregunta",
      keepEditing: "Seguir editando",
      saveDraftInstead: "Guardar borrador",
      close: "Cerrar",
      allClear: "No queda nada por revisar.",
      inSection: "en {section}",
      noSection: "sin apartado",
      serverRejected:
        "El servidor no aceptó la ficha. Las respuestas y las fotografías se conservan; corrige lo indicado y vuelve a enviar.",
    },
    /* ---- Navegación por apartados ---- */
    sketch: {
      hint: "Adjunta el croquis del predio: una fotografía del dibujo, una imagen del levantamiento o el plano en PDF. No hay editor de dibujo: lo que se guarda es el croquis que ya existe.",
      none: "Todavía no hay croquis adjunto.",
      choose: "Elegir imagen o PDF",
      uploading: "Subiendo…",
      saveFirst:
        "Guarda el borrador antes de adjuntar el croquis: el adjunto se cuelga de la ficha.",
      uploadFailed: "No se pudo subir el archivo. Inténtalo otra vez.",
      storageUnavailable: "El almacenamiento de este entorno no admite subidas desde el navegador.",
    },
    sections: {
      index: "Apartados",
      indexHint: "Toca un apartado para ir a él. Las respuestas se conservan al moverte.",
      position: "Apartado {current} de {total}",
      previous: "Apartado anterior",
      next: "Apartado siguiente",
      all: "Ver toda la ficha",
      withIssues: "{count} por revisar",
      answered: "{answered} de {total} respondidas",
      ungrouped: "Sin apartado",
    },
    /* ---- Despliegues geográficos ---- */
    territory: {
      chooseFirst: "Elige primero {parent}.",
      search: "Escribe para buscar…",
      noMatches: "Ningún resultado.",
      cleared: "Cambiaste {parent}, así que {child} ya no corresponde. Vuelve a elegirlo.",
      catalogSource: "Catálogo oficial {source} · edición {edition}",
      missingCatalog:
        "El catálogo territorial no está descargado en este teléfono. Conéctate y pulsa «Actualizar trabajo asignado»; lo que ya escribiste se conserva.",
      notApplicable: "No aplica según la respuesta anterior; se conserva lo que ya escribiste.",
    },
    /* ---- Abrir la operación de campo ---- */
    instrument: {
      retireTitle: "Retirar del operativo",
      retireLead:
        "Retirar una ficha es decir que este estudio deja de preguntarla. Conserva todo lo que ya respondió —sus versiones, sus respuestas, sus hallazgos y lo que citen los informes— y deja de abrirse trabajo nuevo contra ella: no se ofrece al asignar un predio, no aparece en encuestas sueltas y el teléfono deja de traerla.",
      retireWarning:
        "Si tiene campañas abiertas se cierran en el mismo acto. Las asignaciones pendientes de esas campañas quedan retiradas del trabajo de cada teléfono, y lo capturado en el dispositivo se conserva y se marca.",
      retireReason: "Por qué se retira",
      retireReasonHint:
        "Queda en el registro. Alguien que abra este estudio dentro de un año leerá esto para entender por qué una ficha entregada se detiene aquí.",
      retireAsk: "Retirar «{name}» del operativo",
      retireConfirm: "Sí, retirarla",
      retired: "«{name}» quedó fuera del operativo. Campañas cerradas: {campaigns}.",
      restore: "Volver a ofrecerla",
      restored:
        "«{name}» vuelve a estar disponible. No se reabrió ninguna campaña: eso se decide aparte.",
      retiredBadge: "Retirada del operativo",
    },
    campaign: {
      createTitle: "Abrir campaña",
      createLead:
        "Una campaña conecta un cuestionario publicado con las asignaciones de predios. Se abre como borrador; activarla es una decisión aparte.",
      name: "Nombre de la campaña",
      namePlaceholder: "Levantamiento predial — primera etapa",
      version: "Cuestionario publicado",
      noVersions:
        "Este proyecto todavía no tiene ningún cuestionario publicado. Se escribe y se publica en Preparar proyecto › Formularios.",
      allInstrumentsTaken:
        "Cada versión publicada de este proyecto ya tiene su propia campaña. Para abrir otra sobre la misma versión, primero se cierra la que está en campo.",
      instrumentTaken: "{instrument} {version} — ya tiene campaña: {campaign}",
      successorNote:
        "{instrument} está en campo con «{campaign}». Abrir una campaña sobre otra versión crea un borrador al lado: no cambia la campaña vigente, no reasigna predios y ningún teléfono la descarga hasta que cierres la vigente y actives esta.",
      successorSuffix: "(la ficha está en campo con otra versión)",
      closeTitle: "Cerrar esta campaña",
      closeLead:
        "Cerrar deja la campaña como historia: conserva sus asignaciones, visitas, fichas, respuestas y fotografías, y deja de ser la operación vigente.",
      closeConsequences:
        "Al cerrarla: los teléfonos dejan de descargarla y no podrán enviar capturas nuevas contra ella; {assignments} asignaciones y {submitted} fichas enviadas se conservan y se siguen consultando; el predio queda libre para asignarse a otra persona en la campaña siguiente; y las fichas ya respondidas conservan para siempre la versión del cuestionario con la que se preguntaron.",
      closeConfirm: "Sí, cerrar la campaña",
      closeCancel: "No cerrarla",
      closed: "Campaña cerrada. Queda como historia de la operación.",
      channel: "Canal de captura",
      channelMobile: "EIA Field (teléfono)",
      channelWeb: "Formulario web",
      startsOn: "Inicio previsto",
      targetOn: "Cierre previsto",
      create: "Crear campaña",
      created: "Campaña creada como borrador.",
      alreadyOpen: "Ya existe un borrador idéntico; se mantiene ese.",
      draftTitle: "Borrador sin activar",
      draftLead:
        "Asigna al menos un predio y luego actívala. Hasta entonces ningún teléfono la descarga.",
      assignmentCount: "{count} asignaciones",
      activate: "Activar campaña",
      activated: "Campaña activada.",
      activeTitle: "Campaña activa",
      goToAssignments: "Ir a asignación de predios",
    },
    /* ---- Asignación de levantamientos (bloque 3) ---- */
    assignments: {
      instrumentPicker: "Ficha que se está asignando",
      instrumentAssigned: "{count} predios asignados",
      title: "Asignación de predios",
      lead: "Quién levanta cada predio de la campaña. Se decide aquí; no hay reparto automático.",
      parcel: "Predio",
      technician: "Técnico",
      unassigned: "Sin asignar",
      choose: "Elegir técnico",
      assign: "Asignar",
      reassign: "Cambiar",
      workStarted: "Con trabajo capturado",
      workStartedHelp:
        "Ya hay una visita o una respuesta. Para corregir lo levantado se solicita una revisita.",
      openCount: "{count} pendientes",
      saved: "Asignación guardada.",
      noCampaign: "Esta campaña no existe o ya no recibe trabajo.",
      /* ---- «Asignar técnico»: un predio, una persona, todas las fichas ---- */
      boardTitle: "Predios y fichas",
      boardLead:
        "Un predio por tarjeta. Cada predio tiene un responsable y las fichas que el proyecto levanta; se asignan de una vez.",
      assignTechnician: "Asignar técnico",
      road: "Vía",
      abscissa: "Abscisa",
      sector: "Sector",
      currentResponsible: "Responsable actual",
      noResponsible: "Sin responsable asignado",
      /*
       * El propietario de la cartografía en el tablero (ADR-062, ADR-064). Dos mensajes, porque
       * «el archivo no nombra a nadie» es un dato y no un hueco, y la etiqueta tiene que decir de
       * quién es ese identificador para que nadie lo lea como una conclusión del estudio.
       */
      ownerReference: "Propietario según cartografía · confirmar",
      ownerReferenceMissing: "Cartografía sin propietario",
      fichasToEnable: "Fichas que se habilitarán",
      willEnable: "{parcel} · Se habilitarán {count} encuestas para la persona seleccionada",
      willEnableMany:
        "{parcels} predios · Se habilitarán {count} encuestas para la persona seleccionada",
      confirmAssignment: "Asignar las encuestas",
      assignWithoutActivating: "Preparar el reparto sin activar",
      assignWithoutActivatingHelp:
        "Reparte los predios y deja las campañas en borrador. Activar es un paso aparte, y conviene cuando todavía falta la autorización de captura: una negativa al activar deshace también el reparto.",
      openMap: "Ver el predio en el mapa",
      openFichas: "Ver las fichas",
      /*
       * `predio(s)` y `encuesta(s)`, como el resto del catálogo: asignar un predio decía
       * «1 predios · 3 encuestas habilitadas», que es la primera frase que ve quien acaba de
       * repartir el trabajo del día.
       */
      assignedOk: "{parcels} predio(s) · {accesses} encuesta(s) habilitada(s) para {person}.",
      assignedReused: "{reused} ya estaban habilitadas y no se tocaron.",
      activatedCampaigns: "{count} campaña(s) quedaron en campo.",
      awaitingActivation:
        "{count} campañas quedaron en borrador: hasta que una coordinadora las active, ningún teléfono las descarga.",
      heldTitle: "Este predio ya tiene responsable",
      heldOtherResponsible:
        "{parcel} está a cargo de {person}. Cambiar de responsable es una decisión aparte; nada se modificó.",
      heldWorkCaptured:
        "{parcel} ya tiene trabajo levantado por {person}. No se reasigna: lo levantado se corrige con una revisita.",
      heldUnknownPerson: "otra persona del equipo",
      notReadyTitle: "Falta preparar una ficha",
      notReadyNoPublishedVersion:
        "«{instrument}» no tiene ninguna versión publicada. Se escribe y se publica en Preparar proyecto › Formularios.",
      notReadyAmbiguousVersion:
        "«{instrument}» tiene más de una versión publicada y ninguna campaña vigente. Abre la campaña indicando con qué versión se levanta.",
      notReadyNoCampaign:
        "«{instrument}» no tiene campaña vigente, y abrir una es cosa de una coordinadora.",
      notReadyCampaignVersionNotPublished:
        "La campaña vigente de «{instrument}» apunta a una versión que no está publicada.",
      notReadyAmbiguousCampaign:
        "«{instrument}» tiene dos campañas en borrador: no está decidido cuál es la operación.",
      noInstruments:
        "Este proyecto todavía no tiene fichas. Se escriben y se publican en Preparar proyecto › Formularios.",
      /* ---- Qué es este operativo: ensayo o trabajo real (ADR-046) ---- */
      regimeTitle: "Falta decir qué es este operativo",
      regimeUndeclared:
        "Para habilitar {sheets} hay que abrir su campaña, y nadie ha dicho todavía si este proyecto es un ensayo o el levantamiento real. Elígelo y vuelve a asignar: no se escribió nada.",
      regimeDisagrees:
        "Las campañas de este proyecto ya están declaradas como «{regime}». Lo que se abra aquí tiene que ser lo mismo; no se escribió nada.",
      regimeQuestion: "¿Qué es este operativo?",
      regimeHelp:
        "Se pregunta una sola vez, porque esta asignación abre la primera campaña del proyecto. Lo que elijas queda en el origen de cada visita, cada respuesta y cada fotografía que venga después, y no se puede reetiquetar.",
      regimeChoose: "Elegir",
      regimeOfProject: "Este proyecto está declarado como «{regime}».",
      /* ---- Cambiar de responsable: el predio completo (ADR-046, TD-157) ---- */
      changeResponsible: "Cambiar de responsable",
      changeResponsibleHelp:
        "Mueve las fichas vivas de este predio a otra persona, todas en un solo paso. Lo ya levantado no se mueve: eso se corrige con una revisita.",
      responsibleMoved: "{parcel} queda a cargo de {person}: se movieron {fichas} fichas.",
      responsibleUnchanged: "{parcel} ya estaba a cargo de {person}. No se modificó nada.",
      responsibleNothingAssigned:
        "{parcel} no tiene nada asignado todavía. Asigna el predio en lugar de cambiar de responsable.",
      responsibleWorkCaptured:
        "{parcel} ya tiene trabajo levantado por {person}. No se mueve: lo levantado se corrige con una revisita.",
      /* ---- Dejar el predio sin responsable (TD-169) ---- */
      releaseResponsible: "Dejar sin responsable",
      releaseResponsibleHelp:
        "Devuelve este predio a los disponibles: sus fichas vivas dejan de ser de nadie y vuelve a poder asignarse desde cero. Lo ya levantado no se devuelve.",
      releaseConfirm: "¿Dejar {parcel} sin responsable? Volverá a contar como disponible.",
      responsibleReleased:
        "{parcel} vuelve a estar disponible: se devolvieron {fichas} fichas que estaban a cargo de {person}.",
      responsibleReleaseNothingAssigned:
        "{parcel} no tiene nada asignado, así que no hay nada que devolver.",
      responsibleReleaseWorkCaptured:
        "{parcel} ya tiene trabajo levantado por {person}. No se devuelve: lo levantado se corrige con una revisita, no retirando la asignación que lo sostiene.",
    },
    /* ---- Autorización de captura propia (ADR-043) ---- */
    captureAuthorization: {
      title: "Autorización de captura propia",
      lead: "Coordinación autoriza a una persona concreta a levantar fichas en un operativo, durante un plazo. No cambia su rol ni los permisos de nadie más.",
      scopeNote:
        "Una autorización alcanza dos cosas: iniciar la visita y enviar la ficha de sus propias asignaciones, y declarar la fotografía de su propia visita. No da acceso a las respuestas ni a las fotografías de otras personas, ni a los predios de otros técnicos, ni la convierte en candidata para las asignaciones prediales ordinarias.",
      assemblyNote:
        "El encargo de una asamblea es otra cosa y se registra en la invitación: autorizar la captura de una ficha no autoriza nada sobre una convocatoria, y viceversa.",
      grantTitle: "Autorizar a una persona",
      person: "Persona",
      choosePerson: "Elegir persona",
      operationKind: "Clase de operativo",
      operationKindCampaign: "Operativo predial",
      operationKindJornada: "Jornada sin campaña",
      operation: "Operativo",
      chooseOperation: "Elegir operativo",
      operationLabel: "Nombre de la jornada",
      operationLabelPlaceholder: "Asamblea de Los Hachos, 11 de diciembre",
      operationLabelHelp:
        "Una entrevista levantada antes de que llegue la cartografía no pertenece a ninguna campaña: no hay predio, ni geometría, ni asignación. La jornada se nombra en palabras, porque no existe ninguna fila que señalar y crear una campaña para sostener el dato mostraría un operativo que nadie abrió.",
      instruments: "Fichas autorizadas",
      instrumentsHelp:
        "Se nombran una por una. No hay «todas las fichas del proyecto»: una ficha publicada el mes que viene no se añadiría sola.",
      validFrom: "Desde",
      validUntil: "Hasta",
      reason: "¿Por qué se autoriza?",
      reasonHelp:
        "Queda en el registro, atribuido a quien autoriza, y no se modifica después. Una autorización nueva es otra fila; retirarla es una revocación.",
      grant: "Autorizar",
      granting: "Autorizando…",
      granted: "Autorización registrada.",
      revoke: "Revocar",
      revokeReason: "¿Por qué se revoca?",
      revoked: "Autorización revocada. Deja de tener efecto de inmediato.",
      listTitle: "Autorizaciones de este proyecto",
      empty: "Todavía no hay autorizaciones en este proyecto.",
      noPeople:
        "No hay a quién autorizar: un técnico de campo ya levanta por su rol, y nadie se autoriza a sí mismo.",
      noOperations:
        "No hay operativos prediales abiertos. Una autorización todavía puede nombrar una jornada, que es la clase que no necesita campaña.",
      window: "Del {from} al {until}",
      grantedBy: "Autorizada por {name}",
      unknownPerson: "Sin nombre registrado",
      state: {
        active: "Vigente",
        scheduled: "Programada",
        expired: "Vencida",
        revoked: "Revocada",
        suspended: "Suspendida — la membresía de la persona no está activa",
      },
      pendingEffect:
        "Registro y comprobación. El efecto sobre la captura queda pendiente de la confirmación del alcance y la vigencia; hasta entonces esta pantalla registra la decisión y deja comprobarla, y no amplía lo que nadie puede hacer hoy.",
      checkTitle: "Comprobar",
      check: "Comprobar esta autorización",
      checkAllowed: "Autorizada ahora mismo.",
      checkRefused: "No autorizada ahora mismo: {reason}",
      refusal: {
        none_granted: "no hay ninguna autorización para esta persona",
        not_this_person: "la autorización es de otra persona",
        not_this_operation:
          "la autorización es de otro operativo: una de operativo predial no responde por una captura sin campaña, ni una de jornada por la de una campaña",
        instrument_not_allowed: "la ficha no está en la lista autorizada",
        not_yet_valid: "el plazo todavía no empieza",
        expired: "el plazo terminó",
        revoked: "fue revocada",
        membership_inactive: "la membresía de la persona no está activa",
      },
    },
    /* ---- Socializaciones (bloque 3, ADR-041) ---- */
    socializations: {
      title: "Socializaciones",
      lead: "Convocatorias y las invitaciones que se entregan predio por predio.",
      newEvent: "Nueva convocatoria",
      eventTitle: "Título",
      purpose: "Propósito",
      startsAt: "Fecha y hora",
      timezone: "Zona horaria",
      location: "Lugar",
      create: "Crear convocatoria",
      created: "Convocatoria creada.",
      save: "Guardar",
      saved: "Guardado.",
      frozen:
        "Esta convocatoria ya tiene invitaciones: su fecha, su lugar y su título no cambian. Una convocatoria distinta es otra convocatoria.",
      schedule: "Programar",
      cancel: "Cancelar convocatoria",
      cancelReason: "¿Por qué se cancela?",
      cancelled: "Convocatoria cancelada.",
      complete: "Marcar como realizada",
      noEvents: "Todavía no hay convocatorias en este proyecto.",
      invitations: "Invitaciones",
      invitationsLead:
        "Una invitación por predio. Las visitas que hagan falta para entregarla son intentos de entrega, no invitaciones distintas.",
      generate: "Generar invitaciones",
      generated: "{created} invitaciones nuevas; {skipped} ya existían.",
      selectParcels: "Predios a invitar",
      suggested: "Sugerido: {name}",
      noSuggestion: "Sin sugerencia",
      surveyed: "Con ficha levantada",
      alreadyInvited: "Ya invitado",
      recipient: "Destinatario",
      recipientHelp: "Opcional. Un nombre de una lista, si lo hay.",
      counters: "Invitaciones",
      delivered: "Entregadas",
      pending: "Pendientes",
      refused: "Rechazadas",
      cancelledCount: "Canceladas",
      attempts: "Intentos",
      attemptsHelp:
        "Visitas realizadas. Una invitación puede requerir varios intentos de entrega: tres visitas al mismo predio siguen siendo una sola invitación.",
      attemptOutcome: "Resultado",
      attemptWhen: "Cuándo",
      attemptWho: "Quién",
      attemptNote: "Nota",
      evidence: "Evidencia",
      evidenceYes: "Con fotografía",
      evidenceNo: "Sin fotografía",
      print: "Invitación imprimible",
      printTitle: "Invitación",
      printGreeting: "Se le invita a la socialización del proyecto",
      printWhen: "Fecha y hora",
      printWhere: "Lugar",
      printParcel: "Predio",
      printReference: "Referencia de la invitación",
      printNoAccount: "Esta invitación no crea ninguna cuenta ni requiere registrarse.",
      filterAll: "Todas",
      filterByStatus: "Estado",
      filterByTechnician: "Técnico",
    },
    /* ---- Encuestas por vincular (migración 0066) ---- */
    /**
     * *Encuestas y respuestas* — abrir lo recibido y bajarlo (ADR-059).
     *
     * `readOnlyNotice` está en la pantalla y no sólo en el código porque la ausencia de botones no
     * explica nada: quien abre una encuesta para revisarla tiene que leer que no la va a modificar.
     */
    responses: {
      title: "Encuestas y respuestas",
      description:
        "Lo que el servidor ha recibido de campo: encuestas enviadas y borradores ya sincronizados, con la versión de la ficha con la que se contestó cada una.",
      empty: "Sin captura recibida",
      open: "Ver respuestas",
      emptyHint:
        "Cuando un técnico envíe una ficha, o su teléfono sincronice un borrador, aparecerá aquí.",
      refresh: "Actualizar",
      view: "Ver respuestas",
      downloadXlsx: "Descargar Excel",
      downloadCsv: "Descargar CSV",
      downloadSet: "Descargar el conjunto filtrado",
      filters: "Filtros",
      filterInstrument: "Ficha",
      filterSearch: "Predio o folio",
      filterTechnician: "Técnico",
      filterStatus: "Estado",
      filterFrom: "Desde (fecha de envío, o de inicio si es borrador)",
      filterTo: "Hasta (fecha de envío, o de inicio si es borrador)",
      filterAll: "Todas",
      includeDrafts: "Incluir borradores recibidos",
      apply: "Aplicar filtros",
      clear: "Quitar filtros",
      draftNotice:
        "Borrador recibido: el teléfono ya lo sincronizó y el técnico aún no lo ha enviado. No es una encuesta terminada.",
      readOnlyNotice:
        "Vista de lectura. Desde aquí no se modifica ninguna respuesta: para corregir lo levantado se solicita una revisita.",
      correctionOf: "Corrige a una encuesta anterior",
      supersededBy: "Sustituida por una captura posterior",
      attachments: "Adjuntos",
      noAttachments: "Sin adjuntos",
      answers: "Respuestas",
      resultCount: "{shown} de {total} encuesta(s)",
      truncated:
        "Se muestran las {shown} más recientes. La descarga incluye todas las que cumplen el filtro.",
      exportDenied:
        "Tu rol consulta las respuestas y no las exporta. La descarga la hace coordinación o revisión.",
    },
    looseCaptures: {
      title: "Encuestas por vincular",
      lead: "Entrevistas levantadas antes de que existiera su destino. Vincular una es decir a qué vía y, si corresponde, a qué predio pertenece; no entrega nada y no acredita que alguien visitara un domicilio.",
      pendingCount: "{count} sin vincular",
      allPlaced: "Todas las entrevistas levantadas tienen un destino registrado.",
      none: "Todavía no hay entrevistas levantadas sin predio en este proyecto.",
      noneNote:
        "Aquí aparecen las entrevistas que un técnico levanta en una asamblea o un recorrido antes de que llegue la cartografía. Mientras no haya ninguna, esta pantalla no muestra cifras.",
      folio: "Folio",
      instrument: "Ficha",
      capturedBy: "Levantada por",
      occurredOn: "Día de la entrevista",
      receivedOn: "Recibida",
      place: "Lugar referido",
      community: "Comunidad convocada",
      suggestedRoad: "Vía anotada en campo",
      suggestedRoadNote:
        "Lo que alguien escribió en campo. Escribir el nombre de una vía no crea una vía: mientras no se vincule, no es una referencia del proyecto.",
      answers: "Respuestas",
      answersNotIncluded: "Respuestas: no incluidas en tu rol",
      fieldNote: "Nota de campo",
      destination: "Destino",
      noDestination: "Todavía sin destino",
      unknownPerson: "Sin nombre registrado",
      open: "Abrir",
      back: "Volver a las encuestas por vincular",
      draftChip: "Borrador",
      openNoAnswersChip: "Sin respuestas",
      draftPlaceableNotice:
        "Esta entrevista todavía es un borrador. Registrar su destino no la envía, no cierra ninguna visita y no modifica ninguna respuesta: solo deja dicho a qué vía o predio pertenece, para que no haya que volver a levantarla cuando llegue la cartografía.",
      withdraw: "Deshacer este destino",
      withdrawHint:
        "El vínculo queda en el historial con su autor y su motivo; la entrevista vuelve a aparecer como pendiente de Cartografía.",
      withdrawReason: "Por qué se deshace",
      withdrawConfirm: "Confirmar que se deshace",
      withdrawing: "Deshaciendo…",
      withdrawn: "Destino deshecho. La entrevista vuelve a quedar sin vincular.",
      photosPendingNote:
        "{count} fotografía(s) de esta entrevista todavía no están en el servidor. Las respuestas sí.",
      communityOnlyNotice:
        "Esta entrevista está vinculada a su comunidad y a su vía. Es un destino completo: la ficha pregunta por una comunidad, no por un predio.",
      photographs: "Fotografías de la entrevista",
      photographsNote:
        "Fotografías tomadas en la entrevista y guardadas junto a su folio. No son evidencia de una visita a un predio: nadie visitó un predio aquí. No se publican al cliente, no se envían a ningún proveedor de modelos, no entran al expediente documental y no se dibujan en el mapa; abrir una es una acción deliberada y queda registrada.",
      noPhotographs:
        "No hay fotografías registradas para esta entrevista. Aparecen aquí cuando el técnico las carga desde EIA Field.",
      photographsCount: "Fotografías",
      photographKind: "Tipo",
      photographCapturedAt: "Captura",
      photographSize: "Tamaño",
      photographNote: "Nota del técnico",
      photographFile: "Archivo",
      photographOpen: "Abrir",
      photographHasLocation: "Con ubicación del técnico",
      photographNoLocation: "Sin ubicación",
      answersTitle: "Respuestas de la entrevista",
      answersNote: "Tal como se enviaron. Vincular no modifica ninguna respuesta.",
      noAnswers: "Esta entrevista se abrió y todavía no tiene respuestas guardadas.",
      answersWithheld:
        "Tu rol te permite decidir a qué vía o predio pertenece esta entrevista, y no leer lo que se contestó en ella. No se muestran aquí ni se cuentan arriba: la base de datos no las entrega a este rol. Si necesitas leerlas, pídelo a la coordinación del proyecto o a la especialista social.",
      historyTitle: "Historial de vínculos",
      historyNote:
        "Cada vínculo queda con su autor, su fecha y su motivo. Corregir un destino es un vínculo nuevo que sustituye al anterior; el anterior se conserva íntegro.",
      historyEmpty: "Todavía nadie ha registrado un destino para esta entrevista.",
      historyLive: "Destino vigente",
      historySuperseded: "Sustituido",
      historyReference: "Referencia adicional",
      historyCorrects: "Sustituye a un vínculo anterior",
      linkedBy: "Registrado por {name}",
      reasonGiven: "Motivo: {reason}",
      linkTitle: "Registrar destino",
      stepRoad: "Elegir vía",
      stepPlace: "Elegir predio o comunidad",
      stepReview: "Revisar",
      stepConfirm: "Confirmar vínculo",
      stepPosition: "Paso {current} de {total}",
      roadFromCartography: "Vía de la cartografía del proyecto",
      roadFromField: "Anotada en campo, sin cartografía que la respalde",
      roadOther: "Escribir otra vía",
      roadLabel: "Nombre de la vía",
      noRoads:
        "Este proyecto todavía no tiene vías en su cartografía. Se puede registrar la vía anotada en campo y corregirla cuando la cartografía llegue.",
      chooseRoad: "Vía",
      chooseParcel: "Predio",
      toParcel: "Vincular a un predio",
      toCommunity: "Dejarla en la comunidad y la vía",
      toCommunityHelp:
        "Para una entrevista comunitaria es un destino completo, no un paso pendiente.",
      noParcels:
        "Este proyecto todavía no tiene predios. Se registra la vía y la comunidad; el predio, cuando exista.",
      parcelChainage: "abscisa {value}",
      noProximityNotice:
        "Esta pantalla no propone destinos por cercanía. La ubicación de una asamblea no es la ubicación de un predio: lo elige una persona y escribe por qué.",
      primary: "Es el destino que el estudio toma para esta entrevista",
      additional: "Es una referencia más, y no sustituye al destino vigente",
      reason: "Por qué este destino",
      reasonHint: "Queda en el historial con tu nombre. Mínimo 4 caracteres.",
      reviewTitle: "Lo que se va a registrar",
      reviewNotDelivery:
        "Registrar un destino no entrega nada, no cierra ninguna visita y no modifica las respuestas.",
      confirm: "Confirmar vínculo",
      confirming: "Registrando…",
      linked: "Destino registrado.",
      correct: "Corregir este destino",
      correctHint:
        "El vínculo anterior se conserva con su autor y su motivo; el nuevo dice que lo sustituye.",
      cancel: "Cancelar",
      notFound: "Esta entrevista ya no está disponible en este proyecto.",
      readOnlyNote:
        "Tu rol puede consultar estas entrevistas; registrar su destino corresponde a la coordinación del proyecto.",
      refusal: {
        another_technicians_capture:
          "Esta entrevista la levantó otra persona. Su destino lo registra quien la levantó o la coordinación del proyecto.",
        no_live_link_to_withdraw:
          "Esta entrevista no tiene ningún destino vigente que se pueda deshacer.",
        not_the_live_link:
          "El destino vigente cambió mientras lo revisabas. Abre el historial y vuelve a intentarlo sobre el vínculo que está vigente ahora.",
        parcel_of_another_project: "Ese predio no pertenece a este proyecto.",
        superseded_link_not_found:
          "El vínculo que se iba a corregir ya no está en el historial de esta entrevista.",
        superseded_link_already_superseded:
          "Ese vínculo ya fue corregido por otro. Abre el historial y corrige el destino vigente.",
        another_primary_link_exists:
          "Otra persona registró un destino para esta entrevista mientras la revisabas. Abre el historial: para cambiarlo se corrige el destino vigente.",
      },
    },
    temporaryParcels: {
      title: "Predios temporales por revisar",
      lead: "Predios que un técnico encontró en campo y que la cartografía entregada no contiene. Un temporal no es un predio del estudio: no tiene código catastral, no tiene geometría y no cuenta para la cobertura. Resolver uno es decir si corresponde a un predio que ya existe, si debe llegar en la próxima entrega cartográfica, o si no procede.",
      pendingCount: "{count} sin resolver",
      allSettled: "Todos los predios temporales declarados tienen una decisión registrada.",
      none: "Todavía no hay predios temporales declarados en este proyecto.",
      noneNote:
        "Aquí aparecen los predios que un técnico declara desde el sitio cuando la cartografía no los contiene. Mientras no haya ninguno, esta pantalla no muestra cifras.",
      folio: "Folio",
      folioNote:
        "Identificador de EIA Studio para este marcador. No es, y nunca llega a ser, un código catastral.",
      declaredBy: "Declarado por",
      declaredOn: "Día de la declaración",
      receivedOn: "Recibido",
      place: "Lugar referido",
      community: "Comunidad",
      suggestedRoad: "Vía anotada en campo",
      neighbourReference: "Referencia de vecindad",
      neighbourNote:
        "Lo que el técnico dijo para ubicarlo. Es una pista para quien lo revise; el producto no la resuelve contra ningún predio.",
      fieldNote: "Nota de campo",
      technicianPosition: "Posición del técnico",
      technicianPositionNote:
        "Dónde estaba quien declaró, no dónde está el domicilio. Es una referencia: la cercanía no decide a qué predio corresponde un temporal, lo decide una persona y escribe por qué.",
      noPosition: "Sin posición registrada",
      positionOutcome: {
        not_attempted: "No se intentó obtener la posición",
        captured: "Posición obtenida",
        denied: "El dispositivo no autorizó la ubicación",
        unavailable: "No hubo señal para obtener la posición",
      },
      accuracy: "Precisión declarada: {value} m",
      linkedCaptures: "Encuestas asociadas",
      linkedCapturesNote:
        "Cuántas entrevistas sueltas tienen este marcador como destino vigente. Abrirlas es la bandeja de encuestas, con su propio permiso.",
      decisionTitle: "Resolver este predio temporal",
      decisionNote:
        "Queda con tu nombre, su fecha y su justificación, y no se puede editar. Cambiar de criterio es una decisión nueva que deja la anterior a la vista.",
      decisionHelp: {
        MATCHES_EXISTING_PARCEL:
          "El técnico encontró un predio que sí está en la cartografía, con otro nombre o sin que lo reconociera en el momento.",
        AWAITS_NEW_CARTOGRAPHY:
          "El predio existe y falta en la cartografía. Registrarlo aquí **no** crea el predio: entra cuando llegue la entrega, con su geometría y su origen.",
        DISMISSED:
          "Duplicado, un error de captura, o un sitio que no corresponde al proyecto. Nada se borra: la declaración y esta decisión quedan.",
      },
      chooseParcel: "Predio al que corresponde",
      noParcels:
        "Este proyecto todavía no tiene predios en su cartografía, así que no se puede señalar uno. Se puede registrar que debe llegar en la próxima entrega.",
      justification: "Por qué",
      justificationHint: "Queda en el historial con tu nombre. Mínimo 12 caracteres.",
      decide: "Registrar decisión",
      deciding: "Registrando…",
      decided: "Decisión registrada.",
      /*
       * Una decisión que nombra un predio **arrastra las entrevistas del folio a ese predio**, en
       * la misma transacción (ADR-051 §5). Decirlo aquí, y con la cuenta, es lo que convierte el
       * recorrido en uno que termina: antes la pantalla decía «Decisión registrada» y las tres
       * encuestas seguían colgadas de un marcador.
       */
      decidedAndRelinked:
        "Decisión registrada. {count} entrevista(s) quedaron vinculadas al predio.",
      historyTitle: "Decisiones",
      historyEmpty: "Todavía nadie ha resuelto este predio temporal.",
      decidedBy: "Resuelto por {name}",
      noParcelCreatedNotice:
        "Resolver un temporal no crea un predio, no modifica la cartografía y no cambia cuántos predios tiene el proyecto. La cartografía entra por una entrega, con su archivo, su huella y su responsable.",
      readOnlyNote:
        "Tu rol puede consultar estos predios temporales; resolverlos corresponde a Cartografía o a la coordinación del proyecto.",
      unknownPerson: "Sin nombre registrado",
      refusal: {
        justification_too_short:
          "La justificación es demasiado corta. Esta decisión es el motivo registrado por el que el predio de un hogar existe o no existe en el estudio.",
        parcel_not_in_this_project: "Ese predio no pertenece a este proyecto.",
        parcel_required_for_match:
          "Para decir que corresponde a un predio existente hay que señalar cuál.",
        parcel_named_without_match:
          "Esta decisión no señala ningún predio. Un predio solo se nombra al decir que el temporal corresponde a ese predio.",
      },
    },
  },
  quality: {
    title: "Control de consistencia",
    lastRun: "Última revisión: {when}",
    neverRun: "Todavía no se ha ejecutado ninguna revisión",
    run: "Ejecutar revisión",
    running: "Ejecutando…",
    runDone: "Revisión ejecutada.",
    lead: "El control de consistencia señala discrepancias entre dos fuentes del expediente. No determina cuál de las dos es correcta, ni declara conformidad: esa decisión, con su justificación, es de un especialista y queda registrada de forma permanente.",
    restrictedData: "la revisión de consistencia del expediente",
    open: "Abiertos",
    underReview: "En revisión",
    highSeverity: "Severidad alta",
    accepted: "Aceptados",
    resolved: "Resueltos",
    dismissed: "Descartados",
    findings: "Hallazgos",
    findingsCount: "{count} en total",
    noFindingsAfterRun:
      "La última revisión no encontró discrepancias entre las fuentes que compara el conjunto de reglas vigente.",
    neverRunOnProject: "Todavía no se ha ejecutado ninguna revisión sobre este proyecto.",
    findingsCaption: "Hallazgos de consistencia, ordenados por estado y severidad",
    findingCode: "Código",
    finding: "Hallazgo",
    type: "Tipo",
    severity: "Severidad",
    interdisciplinary: "Revisión interdisciplinaria",
    rulesTitle: "Reglas vigentes",
    rulesNote: "Lo que esta revisión comprueba, haya encontrado algo o no",
    ruleVersion: "versión {version}",
    decisionRecorded: "Decisión registrada.",
    detectedAt: "Detectado {when} · regla {rule}",
    interdisciplinaryNote:
      "Este hallazgo contrasta criterios de más de una disciplina y no debería resolverse desde una sola.",
    evidence: "Evidencia",
    evidenceNote: "Las dos fuentes, tal como están escritas. El sistema no decide cuál rige.",
    transcribedFrom: "Transcrito de",
    passageNotMatched: " El pasaje exacto no pudo identificarse por coincidencia literal.",
    reconstructedExtract:
      "Extracto reconstruido del expediente. Sin número de página: el documento todavía no está en el sistema.",
    declaredOnProject: "Valor declarado en la ficha del proyecto.",
    whyFlagged: "Por qué se señaló",
    suggestedAction: "Acción sugerida.",
    decisionTitle: "Decisión de especialista",
    decisionNoteCanDecide:
      "Toda decisión exige una justificación y queda registrada de forma permanente.",
    decisionNoteReadOnly:
      "Tu rol puede consultar los hallazgos; decidirlos corresponde a un revisor.",
    decision: "Decisión",
    justification: "Justificación",
    justificationPlaceholder: "Qué se contrastó y con qué criterio se decide.",
    justificationHint: "Mínimo 12 caracteres. Se conserva de forma permanente y con tu nombre.",
    recording: "Registrando…",
    recordDecision: "Registrar decisión",
    noTransitions: "Este hallazgo no admite más transiciones desde su estado actual.",
    reviewerOnly: "Solo un rol con permiso de revisión puede registrar una decisión.",
    historyTitle: "Historial de decisiones",
    historyEmptyNote: "Todavía nadie ha decidido sobre este hallazgo",
    historyCount: "{count} decisión(es)",
    historyEmptyBody:
      "Cuando alguien decida, la decisión y su justificación quedarán aquí. No se editan ni se borran: un cambio de criterio es una decisión nueva.",
    reviewer: "Revisor",
    evidenceRole: {
      SOURCE_A: "Fuente A",
      SOURCE_B: "Fuente B",
      CONTEXT: "Contexto",
    },
    decisionOption: {
      START_REVIEW: "Tomar para revisión",
      ACCEPT: "Aceptar el hallazgo",
      DISMISS: "Descartar el hallazgo",
      RESOLVE: "Marcar como resuelto",
      REQUEST_INTERDISCIPLINARY: "Solicitar revisión interdisciplinaria",
      REOPEN: "Reabrir",
    },
    decisionHelp: {
      START_REVIEW: "Queda a tu nombre mientras lo revisas.",
      ACCEPT: "La discrepancia es real. Aceptarla no dice cuál de las dos fuentes rige.",
      DISMISS: "Las fuentes son consistentes, o la regla las leyó mal.",
      RESOLVE: "Aceptado y ya corregido en el expediente.",
      REQUEST_INTERDISCIPLINARY: "Necesita el criterio de otra disciplina antes de decidirse.",
      REOPEN: "Hay información nueva, o la decisión anterior debe revisarse.",
    },
    severityLabel: {
      high: "Alta",
      medium: "Media",
      low: "Baja",
    },
    state: {
      OPEN: "Abierto",
      UNDER_REVIEW: "En revisión",
      ACCEPTED: "Aceptado",
      DISMISSED: "Descartado",
      RESOLVED: "Resuelto",
    },
    findingType: {
      NUMERICAL_MISMATCH: "Numérica",
      GEOGRAPHICAL_MISMATCH: "Geográfica",
      TEMPORAL_MISMATCH: "Temporal",
      DOCUMENT_COMPLETENESS: "Completitud",
      CROSS_DOCUMENT_INCONSISTENCY: "Entre documentos",
      MISSING_EVIDENCE: "Evidencia insuficiente",
    },
  },
  social: {
    sections: "Secciones del análisis social",
    noSubmittedResponses:
      "Todavía no hay respuestas enviadas que tabular. El análisis social lee únicamente respuestas enviadas: los borradores de campo no participan en ninguna cifra de esta superficie.",
    codingDisabled:
      "La codificación asistida no está activa en este proyecto. La tabulación determinista no depende de ella y sigue disponible en la pestaña anterior.",
    tabTabulation: "Tabulación",
    tabOpenAnswers: "Respuestas abiertas",
    codingTitle: "Codificación de respuestas abiertas",
    aiUnaffected:
      " La tabulación determinista no depende de un modelo y sigue disponible más arriba.",
    aiNotConfigured:
      "La codificación asistida no está configurada en este entorno, así que no se pueden crear ejecuciones.",
    aiFakeRefused:
      "Este entorno tiene configurado el clasificador determinista de pruebas, que no puede ejecutarse aquí: sus propuestas serían indistinguibles de las de un modelo real.",
    aiBlockedExternal:
      "El proveedor de modelos no está disponible: falta configuración externa. No se sustituye por un clasificador simulado.",
    denominator: {
      submitted: "sobre respuestas enviadas",
      answered: "sobre quienes respondieron la pregunta",
      answered_multi: "sobre quienes respondieron la pregunta (selección múltiple)",
    },
    denominatorHelp: {
      submitted: "Base: todas las respuestas enviadas de esta versión del cuestionario.",
      answered:
        "Base: respuestas enviadas que contestaron esta pregunta. Los porcentajes suman 100 %.",
      answered_multi:
        "Base: respuestas enviadas que contestaron esta pregunta. Cada persona puede elegir varias opciones, así que la suma de los porcentajes puede superar el 100 %.",
    },
    tabulationTitle: "Tabulación de preguntas cerradas",
    noClosedQuestions: "Esta versión del cuestionario no tiene preguntas cerradas tabulables.",
    deterministic: "Cálculo determinista · sin modelo de lenguaje",
    tabulationLead:
      "{template} · versión {version} · {submitted} respuestas enviadas. Las versiones no se suman entre sí: una respuesta solo se interpreta contra el cuestionario que se le hizo.",
    answeredLine: "{answered} respondieron · {unanswered} sin responder · porcentajes {rule}",
    minimum: "Mínimo",
    median: "Mediana",
    mean: "Promedio",
    maximum: "Máximo",
    option: "Opción",
    runCoding: "Ejecutar codificación asistida",
    creatingRun: "Creando ejecución…",
    runCreated: "Ejecución creada.",
    openAnswers: "Respuestas abiertas",
    proposalsReady: "Propuestas listas",
    pendingReview: "Pendientes de revisión",
    validated: "Validadas",
    agreementLabel: "Coincidencia IA · especialista",
    agreementHelp:
      "Proporción de respuestas en las que el especialista mantuvo exactamente las categorías propuestas. El especialista revisó viendo la propuesta, así que esto mide concordancia operativa, no acierto del modelo frente a una codificación independiente.",
    overrideLabel: "Corregidas por el especialista",
    confidenceLabel: "Confianza del modelo",
    confidenceHelp:
      "Valor heurístico que el modelo reporta para priorizar la revisión. No es una probabilidad calibrada, no dice qué proporción acierta y no sustituye la validación de un especialista.",
    queueNote:
      "{count} respuesta(s) en la cola de clasificación. El proceso de fondo las toma de a una; esta pantalla las muestra en cuanto terminan.",
    failedNote:
      "{count} clasificación(es) fallida(s). La tabulación determinista no se ve afectada: sigue disponible arriba.",
    validatedThemes: "Temas validados",
    validatedBase:
      "Solo cuenta lo que un especialista decidió. Base: {reviewed} respuesta(s) validada(s); {unreviewed} sin revisar quedan fuera y no se extrapolan. Una respuesta puede llevar varios temas, así que los porcentajes pueden sumar más de 100 %.",
    noValidatedCodings: "Todavía no hay codificaciones validadas.",
    provisionalTitle: "Distribución provisional de la IA",
    provisionalChip: "Provisional · sin validar",
    provisionalNote:
      "Lo que el modelo propuso, antes de cualquier decisión humana. Se muestra aparte y con su propia base ({count} propuestas) para que no se confunda con el resultado validado.",
    noProposals: "Sin propuestas.",
    schemeTitle: "Esquema de codificación",
    reconstructed: "Reconstruido",
    schemeVersion: "Versión {version}.",
    schemeTechnical: "Detalle técnico del esquema",
    schemeFingerprint:
      "Huella de la definición: {hash}. Dos codificaciones hechas contra la misma huella se hicieron contra el mismo esquema.",
    runsTitle: "Codificaciones asistidas",
    runsCount: "{count} ejecución(es)",
    runsNote:
      "Cada vez que se pidió al modelo que propusiera categorías, y qué devolvió. Son propuestas: ninguna entra en un resultado sin la decisión de un especialista.",
    runWhen: "Cuándo",
    runProposals: "Propuestas",
    runScheme: "Esquema",
    runProposalsOf: "{succeeded} de {queued}",
    runFailed: " · {count} sin resultado",
    runsTechnical: "Detalle técnico de las ejecuciones",
    requestedModel: "Modelo solicitado",
    resolvedModel: "Modelo que respondió",
    adapter: "Adaptador",
    promptVersion: "Instrucción (versión · huella)",
    runStatus: {
      QUEUED: "En cola",
      RUNNING: "En curso",
      COMPLETED: "Completada",
      FAILED: "Fallida",
      BLOCKED: "Bloqueada",
    },
    theme: "Tema",
    responses: "Respuestas",
    percentage: "Porcentaje",
    distribution: "Distribución",
    noOpenAnswers:
      "No hay respuestas abiertas enviadas en esta versión del cuestionario. La codificación asistida solo lee respuestas enviadas con texto.",
    inView: "{count} en vista",
    filterResponses: "Filtrar respuestas",
    filterAll: "Todas",
    filterPendingAi: "Pendientes de IA",
    filterFailed: "IA fallida",
    filterPendingReview: "Pendientes de revisión",
    filterReviewed: "Revisadas",
    filterLowConfidence: "Confianza baja",
    rowMeta: "{question} · versión {version}",
    reviewFirst: " · revisar primero",
    modelAskedForReview: "El modelo pidió revisión humana",
    proposalLabel: "Propuesta de la IA · provisional, sin validar",
    validatedLabel: "Codificación validada por especialista · {decision}",
    closeReview: "Cerrar revisión",
    reviewAndDecide: "Revisar y decidir",
    statusValidated: "Validada",
    statusProposalReady: "Propuesta lista",
    statusFailed: "Clasificación fallida",
    statusProcessing: "Procesando",
    statusQueued: "En cola",
    statusNoProposal: "Sin propuesta",
    reviewRecorded: "Revisión registrada.",
    reviewScheme: "Esquema {version} · {note}",
    categoriesOfVersion: "Categorías de esta versión",
    proposedMark: " · propuesta por la IA",
    acceptProposal: "Aceptar propuesta",
    saveCorrection: "Guardar corrección",
    atLeastOneCategory:
      "Una revisión mantiene al menos una categoría. Si nada aplica, elige la categoría residual.",
  },
  gis: {
    parcelCode: "Código",
    sector: "Sector",
    chainage: "Abscisa",
    side: "Lado",
    area: "Área",
    affectation: "Afectación",
    selection: "Selección",
    selectParcel: "Seleccionar {code}",
    tableCaption: "Predios del corredor. Selecciona un predio para resaltarlo en el mapa.",
    noMatchTitle: "Ningún predio coincide con los filtros",
    noMatchBody: "Ajusta el código, el sector o el estado para volver a ver predios del corredor.",
    searchParcel: "Buscar predio",
    noGeometryTitle: "Este proyecto aún no tiene geometría",
    noGeometryBody:
      "Carga el eje vial y los predios para activar el explorador. Hasta entonces no se muestran capas: no hay cartografía que representar.",
    searchPlaceholder: "Código, sector o abscisa",
    parcelCount: "{total} predios · {visible} en vista",
    layerProvenance: "Procedencia de la capa",
    influenceAreas: "Áreas de influencia del estudio",
    influenceNote:
      "Contorno generalizado para el dibujo; la geometría almacenada es la que entregó el estudio.",
    selectedParcel: "Predio seleccionado",
    noSector: "Sin sector",
    chainageAbbrev: "ABS",
    sideLine: "lado {side}",
    totalArea: "Área total",
    frontage: "Frente sobre la vía",
    estimatedAffectation: "Afectación estimada",
    openWorkspace: "Abrir la ficha del predio",
    viewProvenance: "Ver origen de los datos",
    selectPrompt: "Selecciona un predio en el mapa o en la tabla para ver su ficha territorial.",
    recentre: "Centrar en proyecto",
    parcelSelected: "Predio seleccionado: {code}",
    noParcelSelected: "Ningún predio seleccionado",
    mapIsVisual:
      "El mapa es una representación visual de la tabla de predios. Toda la información está disponible en la tabla, que es navegable con el teclado.",
    basemapLabel: "Fondo del mapa",
    basemapNotConfigured: "Requiere mapa de referencia configurado",
    basemapUnavailable:
      "El mapa de referencia no está disponible. Se mantiene el fondo neutro; las capas del estudio no cambian.",
    basemapCredits: "Mapa de referencia",
    parcelStatusLegend: "Estado del predio",
    north: "Norte",
    northNote: "El mapa no gira: el norte está siempre arriba. Acercar y alejar no lo cambia.",
    coordinates: "Coordenadas",
    coordinatesCentre: "Centro de la vista",
    coordinatesParcel: "Punto dentro del predio {code}",
    coordinatesGeographic: "Geográficas",
    coordinatesProjected: "Proyectadas",
    coordinatesNone: "Este predio no tiene geometría activa, así que no hay un punto que señalar.",
    crsShown: "Se muestran en",
    crsMeasured: "Se miden en",
    crsUtm: "UTM zona {zone} {hemisphere}",
    crsGeographic: "geográficas",
    crsUnknownName: "sin descripción derivable del código",
    crsNote:
      "La descripción se deduce del código EPSG, no se lee de un registro de sistemas de referencia. El dato almacenado es el código.",
    referencePointNote:
      "Es un punto interior del predio, calculado para poder ubicarlo; no es un vértice levantado ni la posición de ninguna vivienda.",
    fieldProgressLegend: "Avance de campo",
    colourBy: "Colorear predios por",
    colourByCartographic: "Estado cartográfico",
    colourByField: "Avance de campo",
    colourByFieldDenied:
      "Tu rol puede leer la cartografía pero no el trabajo de campo del proyecto. No se colorea por avance: un mapa con todos los predios «sin asignar» diría algo falso, y un color no se pone en duda.",
    colourByFieldNoProject: "Sin proyecto activo no hay avance de campo que mostrar.",
    layers: "Capas",
    layersNote: "Qué se dibuja sobre el fondo. Ocultar una capa no cambia ningún dato.",
    layerAlignment: "Eje vial",
    layerParcels: "Predios",
    layerInfluence: "Áreas de influencia",
    layerUnavailable: "Este proyecto no tiene esta capa.",
    tooltipHint:
      "Al pasar el cursor por un predio aparece su código. Con el teclado o en una pantalla táctil, la misma información está en la tabla y en la ficha de la derecha: seleccionar una fila resalta el predio en el mapa.",
    /**
     * *Carga de cartografía* — la entrega por etapas (ADR-045).
     *
     * El eje llega primero y los polígonos días después, así que la pantalla tiene que decir tres
     * cosas que antes no decía: en qué etapa está el proyecto, qué sistema de coordenadas es cuál,
     * y que una entrega preliminar sigue siendo una entrega.
     */
    intake: {
      title: "Carga de cartografía",
      lead: "La cartografía entra en etapas: primero el eje de la vía, que ya se puede activar y consultar en el mapa, y después los polígonos de los predios, que se incorporan a esa misma entrega. Nada se escribe al previsualizar.",
      stateNone: "Este proyecto todavía no tiene cartografía",
      stateNoneBody: "No hay eje ni predios. La primera entrega es el eje de la vía.",
      statePending: "Predios pendientes de carga",
      statePendingBody:
        "El eje de la vía está cargado y activo, y los polígonos de los predios aún no han llegado. El equipo de campo puede ubicarse en el corredor; no hay predios que recorrer todavía, y no se inventa ninguno.",
      stateComplete: "Eje y predios cargados",
      axis: "Eje de la vía",
      axisLength: "Longitud",
      axisOrigin: "Abscisa 0+000",
      axisTerminus: "Final del eje",
      axisBearing: "Rumbo de cuadrícula",
      axisVertices: "Vértices",
      axisPieces: "Partes del eje",
      parcelsLoaded: "Predios con geometría activa",
      condition: "Condición de la entrega",
      stage: "Etapa",
      measuredAgainst: "Medido contra",
      versionLabel: "Versión",
      features: "Elementos",
      producedAt: "Recibido",
      active: "Activa",
      superseded: "Reemplazada",
      history: "Entregas de este proyecto",
      historyNote:
        "Nada se borra al reemplazar una versión: la anterior sigue aquí y se puede consultar.",
      historyEmpty: "Todavía no hay ninguna entrega.",
      formTitle: "Previsualizar una entrega",
      stageField: "Etapa de esta entrega",
      sourceLabel: "Etiqueta de la fuente",
      sourceSha256: "SHA-256 del paquete",
      receivedAt: "Fecha de recepción",
      sourceSrid: "Sistema de origen (EPSG)",
      analysisSrid: "Sistema de análisis (EPSG)",
      parcelCodeField: "Atributo del código del predio",
      conditionField: "Condición",
      alignmentLabel: "Etiqueta del eje",
      alignmentFile: "Archivo del eje (GeoJSON)",
      parcelsFile: "Archivo de predios (GeoJSON)",
      incorporateInto: "Versión del eje contra la que se mide",
      declaredOrigin: "Origen declarado de la abscisa (lon, lat)",
      activate: "Activar al importar",
      identityConfirmed: "El responsable confirma que los códigos designan los mismos predios",
      identityConfirmedNote:
        "Esta casilla sola no levanta la protección contra sustituir un paquete por otro: hace falta una correspondencia revisada, y este producto todavía no la tiene.",
      crsNote:
        "Las cifras del archivo tienen que estar ya en EPSG:4326, longitud primero. El sistema de origen se registra como procedencia y no se reproyecta por él; el de análisis es el proyectado con el que se mide en metros.",
      locationUnverifiable:
        "El código del sistema de análisis no dice por sí mismo dónde se aplica, así que no se comprobó la ubicación. No se adivina ningún sistema.",
      preview: "Previsualizar",
      previewing: "Previsualizando…",
      apply: "Importar lo previsualizado",
      applying: "Importando…",
      planTitle: "Lo que haría esta entrega",
      planApplicable: "La entrega se puede importar",
      planNotApplicable: "La entrega no se puede importar",
      planNothingWritten: "Previsualizar no escribió nada.",
      problems: "Reparos",
      noProblems: "Sin reparos",
      refusal: "Rechazo",
      noRefusal: "Sin rechazo",
      readCounts: "Leídos: {alignments} eje(s), {parcels} predio(s)",
      toCreate: "Predios nuevos",
      toMatch: "Predios reconocidos por su código",
      layersAbsent: "Capas que esta entrega no trae",
      reuses: "Esta entrega ya está cargada: importarla de nuevo no hace nada.",
      fingerprint: "Huella del plan",
      appliedMessage: "Entrega importada.",
      noopMessage: "Ya estaba cargada: no se escribió nada.",
      fileTooLarge:
        "El archivo es demasiado grande para esta pantalla. Una entrega de ese tamaño se carga con la herramienta del operador, que lee el archivo del disco.",
      fileUnreadable: "No se pudo leer el archivo como GeoJSON.",
      importDenied:
        "Tu rol puede consultar la cartografía pero no cargarla. Cargar cartografía es «geometry.import», que tienen el Gestor de información, Cartografía y Coordinación de campo y cartografía; un Coordinador tiene «parcels.write» y no este permiso.",
      operatorScript:
        "Las entregas grandes se cargan con la herramienta del operador; esta pantalla sirve para revisar una entrega y para las que caben en una petición.",
      /*
       * Dos predios entregados que reclaman el mismo terreno (ADR-045 §6). El producto lo informa
       * y no lo repara: recortar una linde sería mover un límite que nadie levantó.
       */
      boundaryReview: "Revisión cartográfica pendiente",
      boundaryReviewBody:
        "Estos pares de predios se superponen en la entrega. El producto no recorta, no ajusta ni decide cuál de los dos tiene razón: la linde la revisa quien la levantó. Los predios afectados se pueden visitar, encuestar y fotografiar con normalidad, y conviene no apoyar en ellos una afectación definitiva hasta que la revisión se cierre.",
      boundaryReviewNone: "Ningún par de predios se superpone.",
      boundaryReviewPairs: "Pares pendientes de revisión",
      boundaryReviewLargest: "Mayor superposición",
      boundaryReviewTolerance:
        "Otros {pairs} pares comparten una linde dibujada dos veces, por debajo de {threshold} m². Se cuentan y no se listan.",
      boundaryReviewMeasured: "Pares medidos",
      boundaryReviewParcels: "Predios con linde en revisión",
      chainageCalculated:
        "La abscisa es calculada. Nadie ha confirmado un origen oficial de abscisado, así que 0+000 es el primer vértice de la línea entregada y cada abscisa se mide a lo largo de ella. No es una estación levantada en campo.",
      chainageDeclared:
        "La entrega declara el origen del abscisado y el producto lo comprobó contra el primer vértice de la línea. La abscisa sigue siendo calculada a lo largo del eje entregado.",
    },
  },
  parcel: {
    zoomIn: "Acercar",
    zoomOut: "Alejar",
    centreParcel: "Centrar predio",
    seeSurroundings: "Ver el entorno",
    mapIsVisual:
      "Mapa del predio {code} sobre cartografía de referencia. Es una representación visual: los datos del predio figuran en la ficha, que es navegable con el teclado.",
    mapShowsSegment:
      "Se dibuja el tramo del eje vial que pasa por este entorno, no la vía completa.",
    mapShowsNoSegment: "El eje vial del proyecto no pasa por el entorno de este predio.",
    mapShowsNeighbours:
      "Se muestran {count} predio(s) vecino(s) de la misma capa, sólo su contorno.",
    mapNeighboursPartial: "Hay más vecinos de los que se dibujan.",
    mapNoBasemapHere:
      "No hay fondo cartográfico disponible. El contorno, el eje y los vecinos se siguen dibujando.",
    tabSummary: "Resumen",
    tabAffectations: "Afectaciones",
    tabVisits: "Visitas",
    tabInstruments: "Instrumentos",
    tabMedia: "Fotografías",
    mediaDeniedTitle: "Fotografías: sin acceso al trabajo de campo",
    mediaDeniedBody:
      "Tu rol puede consultar el predio pero no las fotografías de sus visitas. Una fotografía de un predio puede contener a una persona, un número de casa o una placa, y por eso se rige por el mismo permiso que las respuestas individuales.",
    noMedia:
      "No hay fotografías registradas para este predio. Aparecen aquí cuando un técnico las carga desde EIA Field.",
    mediaTitle: "Fotografías de campo",
    mediaCaption: "Fotografías cargadas durante las visitas a este predio",
    mediaNever:
      "Las fotografías de campo no se publican al cliente, no se envían a ningún proveedor de modelos, no entran al expediente documental y no se dibujan en el mapa. Descargar una es una acción deliberada y queda registrada.",
    mediaKindColumn: "Tipo",
    mediaCapturedAt: "Captura",
    mediaSize: "Tamaño",
    mediaNote: "Nota del técnico",
    mediaOpenColumn: "Archivo",
    mediaOpen: "Abrir",
    mediaHasLocation: "Con ubicación del técnico",
    mediaNoLocation: "Sin ubicación",
    /*
     * *Ver ubicación*: se consulta una fotografía a la vez y queda registrado. La lista dice si
     * hay un punto y nunca el punto, porque es la posición de una persona en un momento.
     */
    mediaViewLocation: "Ver ubicación",
    mediaLocationReading: "Consultando…",
    mediaLocationCoordinates: "{lat}, {lon}",
    mediaLocationAccuracy: "precisión ±{m} m",
    mediaLocationMeasuredAt: "posición obtenida {when}",
    mediaLocationCapturedAt: "fotografía {when}",
    mediaLocationNone: "El dispositivo no obtuvo posición para esta fotografía.",
    mediaLocationCaveat:
      "Es la posición que el dispositivo del técnico calculó, no la de una vivienda, y no " +
      "certifica el lugar ni el momento exactos del disparo.",
    /*
     * La procedencia del intento. Ausente significa **desconocido**: una fotografía declarada por
     * una versión anterior a la migración 0061 no dice nada de esto, que no es lo mismo que decir
     * que no hubo posición.
     */
    mediaLocationSimulated: "POSICIÓN SIMULADA",
    mediaLocationSimulatedBody:
      "La plataforma informó que esta posición la produjo un proveedor simulado. Toda posición de " +
      "un emulador lo es. No es una medición del terreno.",
    mediaLocationOutcomeCaptured: "la plataforma entregó una posición",
    mediaLocationOutcomeDenied: "el técnico no autorizó la ubicación",
    mediaLocationOutcomeTimedOut: "la espera acotada venció sin respuesta",
    mediaLocationOutcomeUnavailable: "la plataforma no pudo entregar una posición",
    mediaLocationOutcomeNotAttempted: "no se pidió la ubicación",
    mediaLocationOutcomeUnknown:
      "La versión que la tomó no informó cómo terminó el intento. Desconocido no es «real».",
    mediaLocationSource: "proveedor: {source}",
    tabQuality: "Calidad",
    sections: "Secciones del predio",
    backToExplorer: "Volver al explorador",
    location: "Ubicación",
    noGeometry:
      "Este predio no tiene geometría activa. Su ficha existe, pero no puede representarse en el mapa hasta que se cargue el polígono.",
    layerLine: "Capa: {layer} · {version}",
    viewLayerProvenance: "Ver origen de la capa",
    territorialRecord: "Ficha territorial",
    chainageMethod: "Método de abscisado",
    viewParcelProvenance: "Ver origen de los datos del predio",
    noAffectations:
      "No hay afectaciones registradas para este predio en la versión activa de la capa.",
    affectationsTitle: "Afectaciones estimadas",
    affectationsCaption: "Afectaciones estimadas del predio {code}",
    category: "Categoría",
    affectedArea: "Área afectada",
    shareOfParcel: "% del predio",
    provenanceColumn: "Origen",
    affectationsNote:
      "Las áreas se calculan sobre la geometría activa; son una estimación cartográfica, no una medición de campo ni un avalúo.",
    visitsDeniedTitle: "Visitas: sin acceso al trabajo de campo",
    visitsDeniedBody:
      "Tu rol puede consultar el predio pero no el trabajo de campo asociado. Acceder al expediente territorial no otorga por sí solo acceso a las visitas.",
    noVisits:
      "No hay visitas registradas para este predio. Cuando un técnico inicie una visita de una campaña activa, aparecerá aquí.",
    visitsTitle: "Visitas de campo",
    visitsCaption:
      "Visitas de campo registradas para este predio. Muestra el estado del trabajo, no las respuestas individuales.",
    visitStart: "Inicio",
    technician: "Técnico",
    form: "Ficha",
    visitsNoteWithAccess: "Las respuestas individuales se consultan desde el análisis social.",
    visitsNoteWithoutAccess:
      "Se muestra el estado del trabajo de campo. Ver una respuesta individual requiere un permiso que tu rol no incluye.",
    pendingTitle: "{label}: aún sin datos",
    instrumentsNote:
      "Las fichas socioeconómicas y demás instrumentos se listarán aquí cuando la bandeja de campo esté implementada.",
    qualityNote:
      "Los hallazgos del control de consistencia referidos a este predio se mostrarán aquí cuando el módulo esté implementado.",
  },
  intake: {
    title: "Preparar proyecto",
    lead: "Lo que EIA Studio necesita para operar este proyecto. No dice nada sobre si el estudio está completo ni sobre su conformidad: eso lo decide un especialista, no una lista de comprobación.",
    stageProject: "Proyecto",
    stageTeam: "Equipo",
    stageGis: "Cartografía",
    stageDocuments: "Documentos",
    stageSurveys: "Formularios",
    stageTemplates: "Plantillas",
    stageReadiness: "Preparación",
    stageActivation: "Activación",
    save: "Guardar",
    saving: "Guardando…",
    saved: "Cambios guardados.",
    readOnly: "Tu rol puede leer la preparación de este proyecto, no editarla.",
    projectName: "Nombre corto",
    officialTitle: "Título oficial del estudio",
    programmeReference: "Programa / referencia",
    locationLabel: "Ubicación",
    profile: "Perfil",
    lifecycle: "Estado",
    offlineMode: "Captura offline",
    teamEmpty: "Todavía no hay nadie asignado a este proyecto.",
    teamNote:
      "Quién está en el proyecto y con qué rol. Añadir a alguien es una acción de la coordinación: si tu rol no la tiene, esta etapa se lee.",
    teamAdd: "Añadir al proyecto",
    teamAdded: "Persona añadida al proyecto.",
    teamRoleChanged: "Papel actualizado.",
    /** El control que corrige un papel ya asignado, no el que añade a alguien. */
    teamChangeRole: "Cambiar papel",
    teamSelf: "Tu propio papel lo cambia otra persona con permiso para gestionar el equipo.",
    teamAllAssigned: "Toda la organización ya está en este proyecto.",
    teamRole: "Rol",
    teamMember: "Persona",
    gisNote: "Las capas activas del proyecto, tal como las dejó la importación.",
    gisDatasets: "{count} versión(es) de capa activa(s)",
    gisParcels: "{count} predio(s) con geometría",
    gisEmpty:
      "Todavía no se ha importado cartografía. La importación se hace con el contrato de importación del producto; esta pantalla no convierte formatos.",
    documentsNote:
      "Cargado no es lo mismo que procesado: un documento cargado existe en el expediente, y sólo cuando termina su procesamiento pueden citarse sus pasajes.",
    documentsEmpty: "Todavía no hay documentos en el expediente de este proyecto.",
    surveysNote:
      "Una campaña resuelve sus respuestas contra una versión publicada, para siempre. Un borrador no es algo con lo que se pueda salir a campo.",
    surveysEmpty: "Todavía no hay cuestionarios en este proyecto.",
    surveyPublished: "Publicada",
    surveyDraft: "Borrador",
    surveyRetired: "Retirada del operativo",
    surveyRetiredNote:
      "Una ficha retirada conserva todo lo que ya respondió: sus versiones, sus respuestas y sus " +
      "hallazgos siguen leyéndose igual. Lo único que cambia es que no se abre trabajo nuevo " +
      "contra ella.",
    surveyLanguages: "Idiomas: {languages}",
    templatesNote:
      "Lo que el perfil del proyecto trae consigo: los instrumentos que declara y el conjunto de reglas de consistencia que se ejecutará.",
    templatesInstruments: "Instrumentos declarados por el perfil",
    templatesRules: "Reglas de consistencia",
    templatesPending:
      "Lo que el perfil trae son valores por defecto, no el contenido. El cuestionario se escribe en la etapa Formularios; las plantillas .docx de entregables se cargan y se activan en Informes.",
    readinessOperable: "EIA Studio puede operar este proyecto.",
    readinessBlocked: "Falta algo antes de poder operar este proyecto.",
    readinessScopeNote:
      "Esta comprobación dice si el producto tiene lo que necesita. No dice que el estudio esté completo ni que cumpla nada.",
    required: "Obligatorio",
    advisory: "Informativo",
    outcomeSatisfied: "Cumplido",
    outcomeBlocked: "Falta",
    outcomeNotApplicable: "No aplica",
    activationNote:
      "Activar mueve el proyecto de planificación a trabajo de campo. Sólo cambia el estado del proyecto: no activa campañas, no asigna trabajo y no publica nada al cliente.",
    activate: "Activar el proyecto",
    activating: "Activando…",
    activated: "Proyecto activado. Su estado es ahora «en campo».",
    activationBlocked: "No se puede activar todavía: hay comprobaciones obligatorias sin cumplir.",
    alreadyActive: "Este proyecto ya salió de planificación.",
    /*
     * La autorización de captura personal (ADR-057). El producto **registra**: nada de lo que
     * sigue dice que una autorización sea válida, suficiente o legal, y no hay palabra que lo
     * sugiera. Lo que se afirma es que alguien con `security.manage` escribió una referencia.
     */
    captureTitle: "Autorización para capturar datos personales",
    captureNote:
      "Mientras no haya una autorización vigente, este proyecto sólo admite simulación operativa: las encuestas sueltas, los predios temporales y la activación de campañas se marcan como simulación. Registrar una autorización no la concede: deja constancia de una decisión tomada fuera de este sistema, con su referencia, su fecha y quién la escribió.",
    captureNone: "Sin autorización vigente. Este proyecto captura como simulación operativa.",
    captureActive: "Autorización vigente",
    captureReference: "Referencia de la decisión",
    captureReferenceHint:
      "Lo que identifica la decisión fuera de este sistema: acta, resolución o contrato, con su número y su fecha. Mínimo 12 caracteres. Se guarda tal cual se escriba.",
    captureExpiry: "Vence el",
    captureExpiryHint: "Opcional. Vacío significa «hasta que se retire».",
    captureNoExpiry: "Sin vencimiento declarado",
    captureRecordedBy: "Registrada por",
    captureRecordedAt: "Registrada el",
    captureRecord: "Registrar la autorización",
    captureRecording: "Registrando…",
    captureRecorded: "Autorización registrada.",
    captureRevoke: "Retirar",
    captureRevoking: "Retirando…",
    captureRevoked: "Autorización retirada. El proyecto vuelve a capturar como simulación.",
    captureRevokeReason: "Por qué se retira",
    captureRevokeReasonHint:
      "Queda en el historial con tu nombre. Mínimo 12 caracteres. Retirar no borra nada: la autorización anterior y su referencia siguen a la vista.",
    captureHistory: "Historial",
    captureWasRevoked: "Retirada",
    captureExpired: "Vencida",
    captureNotYours:
      "Registrar o retirar una autorización no está en tu rol. Puedes ver cuál rige este proyecto.",
    /*
     * Keys carry no dots: a lookup walks the dotted path, so `project.identity` would be
     * unreachable. The rule key is flattened at the call site, as capability keys are.
     */
    rule: {
      project_identity: "Identificación del proyecto",
      project_coordinator: "Coordinación asignada",
      project_cartography: "Cartografía importada",
      project_questionnaire: "Cuestionario publicado",
      project_capture_channel: "Canal de captura configurado",
      project_offline_channel: "Canal compatible con la política offline",
      project_corpus: "Documentos del expediente",
      project_storage: "Almacenamiento de archivos",
    },
    ruleWhat: {
      project_identity:
        "El proyecto declara nombre corto, título oficial y ubicación, que es como se le reconoce en un entregable.",
      project_coordinator:
        "Al menos una persona con rol de coordinación: quien publica al cliente, aprueba entregables y reparte el trabajo de campo.",
      project_cartography:
        "Hay una versión de capa activa con predios con geometría. Informativo: un estudio empieza antes de que llegue su paquete GIS.",
      project_questionnaire:
        "Al menos una versión de cuestionario publicada. Las respuestas se resuelven contra una versión publicada, no contra un borrador.",
      project_capture_channel:
        "La campaña del proyecto declara por dónde se captura. Informativo: un proyecto puede prepararse antes de tener campaña.",
      project_offline_channel:
        "Si el proyecto exige captura sin conexión, su canal debe soportarla. El canal web de EIA Studio no la soporta.",
      project_corpus:
        "Hay al menos un documento en el expediente. Informativo: los documentos llegan a lo largo del estudio.",
      project_storage:
        "Este entorno puede guardar archivos. Informativo: es configuración del despliegue, no del proyecto, y el trabajo de campo no guarda archivos.",
    },
    ruleDetail: {
      missing: "Falta: {missing}",
      parcels: "{parcels} predio(s) con geometría",
      datasets: "{datasets} capa(s) activa(s)",
      published: "{published} versión(es) publicada(s)",
      drafts: "{drafts} borrador(es), ninguna publicada",
      channel: "Canal: {channel}",
      offlineMode: "Política: {offlineMode}",
      documents: "{documents} documento(s)",
    },
    /* Why storage is unavailable, as words. The resolver's own `detail` names environment
       variables and belongs in a log, not on a consultant's screen (ADR-031 §5). */
    storageReason: {
      NOT_CONFIGURED: "El almacenamiento de objetos no está configurado en este entorno.",
      MEMORY_REFUSED_IN_PERSISTENT_ENVIRONMENT:
        "Este entorno tiene configurado el almacenamiento en memoria, que no puede usarse aquí: los archivos desaparecerían con el proceso.",
      BLOCKED_EXTERNAL_CONFIG:
        "Falta configuración externa del almacenamiento: no se sustituye por un almacén temporal.",
      UNKNOWN: "El almacenamiento no está disponible en este entorno.",
    },
  },

  /*
   * Redactar un cuestionario dentro del producto (ADR-037). El vocabulario dice lo que el acto es:
   * se *escribe* un borrador y se *publica* una versión, y publicar es una decisión que no se
   * deshace — por eso la pantalla lo dice antes, no después.
   */
  /* ---- Cargar las tres fichas entregadas (ADR-048) ---- */
  officialSurveys: {
    title: "Cargar las fichas oficiales entregadas",
    lead: "Lee el archivo de especificación de las fichas entregadas y publica una versión de cada una. No se guarda el archivo: lo que queda en el proyecto es el cuestionario.",
    chooseFile: "Elegir el archivo de especificación",
    preview: "Previsualizar",
    apply: "Publicar las fichas",
    applyWithNewVersion: "Publicar como versión siguiente",
    notJson: "Ese archivo no es la especificación: no se pudo leer como JSON.",
    noFile: "Elige primero el archivo de especificación.",
    cannotPublish:
      "Puedes previsualizar, no publicar. Publicar decide que se pregunte a los hogares, y eso lo autoriza Coordinación.",
    runFingerprint: "Huella de la entrega",
    runFingerprintHelp:
      "Nombra las tres definiciones que construye este archivo. Es la misma en cualquier proyecto: no dice dónde se publicarían ni qué hay ya publicado allí.",
    approvalFingerprint: "Huella de la aprobación",
    approvalFingerprintHelp:
      "Nombra la operación completa: este proyecto, este archivo, la acción ofrecida y lo que ya está publicado aquí. Si cambia el archivo, el proyecto, la acción o el estado entre la previsualización y el clic, la huella cambia y no se escribe nada.",
    questions: "{count} preguntas",
    declaredInSpec: "La entrega declara {count}",
    outcomeWouldCreate: "Se crearía con su primera versión publicada",
    outcomeWouldAddVersion: "Se publicaría como versión siguiente",
    applyCompleteOrder: "Declarar el orden de entrega",
    orderCompleted: "se declara la posición {position} de la entrega",
    outcomeAlreadyPublished: "Ya está publicada aquí, idéntica ({label}). No se escribiría nada.",
    outcomeNeedsNewVersion:
      "Ya hay una versión publicada **distinta**. Una versión publicada no se modifica: una corrección es la versión siguiente, y hay que pedirla explícitamente.",
    outcomeBlockedByDraft:
      "Hay un borrador abierto ({label}) que no escribió esta carga. No se toca: conserva su contenido, su autoría y su procedencia.",
    blockedByDraft:
      "No se ofrece publicar: hay un borrador abierto que esta carga no escribió. Resuélvelo — publícalo o descártalo desde Cuestionarios del proyecto — y vuelve a previsualizar.",
    nothingToWrite:
      "No hay nada que escribir: las fichas entregadas ya están publicadas aquí, idénticas.",
    applied: "Publicada como {label}",
    notApplied: "No se escribió: {reason}",
    personalQuestions: "{count} preguntas con datos personales",
    personalNotice:
      "Las preguntas con datos personales siguen sujetas a los controles pendientes antes de recoger información identificable de población real.",
    approvalStale:
      "La operación no es la que se aprobó: el proyecto, la entrega, la acción o lo que ya está publicado aquí no es lo que describía la previsualización. No se escribió nada. Vuelve a previsualizar y aprueba lo que muestre.",
    runBlocked:
      "No se escribió nada: la corrida no se puede completar tal como se aprobó. Vuelve a previsualizar para ver qué instrumento lo impide.",
    selectorTitle: "Lo que ofrece el selector de la campaña",
    selectorFindings: "Hay que revisar el selector",
    selectorClean:
      "El selector ofrece exactamente las fichas entregadas, una versión publicada cada una, y cada una pregunta lo que dice la entrega.",
    findingNotDelivered:
      "El selector también ofrece «{key}», que no es ninguna de las tres fichas entregadas.",
    findingMissing: "Falta «{key}» en el selector.",
    findingNoPublished: "«{key}» no tiene ninguna versión publicada.",
    findingSeveralPublished:
      "«{key}» tiene varias versiones publicadas ({labels}): una campaña tendría que elegir.",
    findingDraftOpen: "«{key}» tiene un borrador abierto ({label}).",
    findingContentDiffers:
      "La versión publicada de «{key}» ({label}) no pregunta lo que dice esta entrega.",
    findingContentUnchecked:
      "Esta corrida no leyó «{key}», así que nadie ha cotejado el contenido de lo que ofrece.",
  },
  /**
   * *Encuestas y respuestas*: el visor de lo recibido y sus descargas (ADR-059).
   *
   * Tres estados y no dos. «Sin responder» dice que nadie contestó; «Respondida · dato reservado»
   * dice que sí hay respuesta y que quien lee no puede verla. Un cero, un «No» y una opción
   * *Ninguna* son respuestas y se escriben; ninguno de los tres es una celda vacía.
   */
  responsesExport: {
    title: "Respuestas de trabajo de campo",
    environment: "Entorno",
    regime: "Régimen del dato",
    instanceId: "Identificador de la encuesta",
    currency: "Vigencia",
    applicable: "¿La pregunta aplicaba?",
    attachmentSection: "Apartado del cuestionario",
    attachmentOrigin: "Procedencia del archivo",
    fileName: "Nombre del archivo",
    project: "Proyecto",
    tenant: "Organización",
    exportedAt: "Descargado el (UTC)",
    filters: "Filtros aplicados",
    statesIncluded: "Estados incluidos",
    responseCount: "{count} encuesta(s)",
    withDrafts: "Incluye borradores recibidos",
    withoutDrafts: "Sólo encuestas enviadas",
    personalIncluded: "Incluye valores personales",
    personalWithheld: "Los valores personales se reservan: tu rol no los exporta",
    sheetResponses: "Encuestas",
    sheetAnswers: "Respuestas",
    sheetAttachments: "Adjuntos",
    reference: "Folio o identificador",
    kind: "Origen",
    parcel: "Predio",
    temporaryParcel: "Predio provisional",
    instrument: "Ficha",
    version: "Versión",
    technician: "Técnico",
    status: "Estado de la encuesta",
    startedAt: "Inicio de captura (UTC)",
    submittedAt: "Envío (UTC)",
    lastAnswerReceivedAt: "Última respuesta recibida (UTC)",
    answeredCount: "Respuestas recibidas",
    corrects: "Corrige a la encuesta",
    supersededBy: "Sustituida por",
    section: "Sección",
    questionCode: "Código de pregunta",
    questionPrompt: "Pregunta",
    answer: "Respuesta",
    answerStateColumn: "Estado de la respuesta",
    optionCodes: "Códigos de opción",
    sensitivity: "Clasificación",
    attachmentKind: "Tipo de adjunto",
    capturedAt: "Capturado el (UTC)",
    sizeBytes: "Tamaño (bytes)",
    mimeType: "Formato",
    note: "Nota",
    link: "Ruta en el producto",
    none: "Sin adjuntos",
    answerState: {
      ANSWERED: "Respondida",
      /* El valor sigue ahí y ya no aplica: las dos cosas, porque las dos son ciertas. */
      ANSWERED_NOT_APPLICABLE: "Respondida · ya no aplica",
      RESERVED: "Respondida · dato reservado",
      UNANSWERED: "Sin responder",
      NOT_APPLICABLE: "No aplica",
    },
    responseKind: {
      ASSIGNED: "Asignada",
      LOOSE: "Suelta",
    },
    currencyState: {
      CURRENT: "Vigente",
      SUPERSEDED: "Sustituida por una corrección",
    },
  },
  questionnaireExport: {
    title: "Preguntas de trabajo de campo",
    index: "Índice",
    project: "Proyecto",
    tenant: "Organización",
    exportedAt: "Descargado el (UTC)",
    scopeNote:
      "Contiene las versiones publicadas de las fichas, sin respuestas de entrevistas. Si hay varias versiones, revisa sus campañas. Las observaciones del archivo no modifican la aplicación.",
    sheet: "Hoja",
    instrument: "Ficha",
    version: "Versión",
    publishedAt: "Publicada el (UTC)",
    campaigns: "Campañas",
    noCampaign: "Sin campaña asociada",
    questionCount: "Preguntas",
    code: "Código",
    ordinal: "N.º",
    section: "Apartado",
    prompt: "Pregunta",
    type: "Tipo de respuesta",
    options: "Opciones (código · etiqueta)",
    required: "Obligatoria",
    condition: "Cuándo aplica",
    constraints: "Validaciones",
    help: "Ayuda",
    notes: "Observaciones de revisión",
    always: "Siempre",
    noExtraRules: "Sin validaciones adicionales",
    appliesWhen: "Aplica cuando {question} es {options}.",
    disabledOtherwise:
      "Se deshabilita al elegir una respuesta distinta de la indicada. Si la pregunta anterior sigue sin respuesta, el campo permanece disponible.",
    minimum: "Mínimo: {value}",
    maximum: "Máximo: {value}",
    maxLength: "Hasta {value} caracteres",
    minDate: "Desde el {value}",
    maxDate: "Hasta el {value}",
    maxDateToday: "La fecha no puede ser posterior a hoy.",
    unit: "Unidad: {value}",
    exclusiveOptions: "Estas opciones se eligen solas: {options}.",
    identifier: "Conservar los dígitos y sus ceros iniciales.",
    phone: "Usar el formato de teléfono admitido.",
    chainage: "Usar notación de abscisa, por ejemplo 0+200.",
    country: "Elegir del catálogo de países.",
    ec_province: "Elegir del catálogo de provincias.",
    ec_canton: "Elegir del catálogo de cantones.",
    ec_parish: "Elegir del catálogo de parroquias.",
    catalogParent: "La lista depende de la pregunta {code}.",
  },
  authoring: {
    captureReviewTitle: "Ajustes de captura",
    captureReviewHint:
      "Revisa los ajustes de selección, lado de la abscisa y preguntas condicionadas. Se aplican a esta copia. Guarda los cambios y publica la nueva versión cuando esté revisada.",
    captureReviewApply: "Aplicar ajustes a este borrador",
    captureReviewApplied: "Ajustes aplicados a esta copia. Guarda los cambios antes de publicar.",
    captureReviewCurrent: "Esta copia ya incluye los ajustes de captura.",
    retirementTitle: "Tercera edición: retirar V5 y V6",
    retirementHint:
      "La coordinación retiró las filas 5 y 6 del ÁREA AFECTADA. Se comprueba el enunciado de las seis antes de tocar nada: si alguno no coincide, no se retira ninguna. V1 a V4 y las demás secciones de coordenadas se conservan.",
    retirementApply: "Retirar V5 y V6",
    retirementApplied:
      "Retiradas del borrador. Revisa la numeración y publica cuando esté conforme.",
    retirementCurrent: "Este borrador ya no tiene V5 ni V6.",
    retirementRefused:
      "No se retira nada: el borrador no coincide con lo que se esperaba. Revisa los apartados antes de seguir.",
    retirementReason: {
      missing_question: "no está en el borrador",
      duplicate_question: "aparece más de una vez",
      unexpected_prompt: "el enunciado no es el esperado",
      referenced_by_condition: "otra pregunta depende de ella",
    },
    integersTitle: "Personas y edades, en números enteros",
    integersHint:
      "Siete preguntas que cuentan personas o años admiten decimales. Nadie ha vivido 2,5 años ni ha contado media persona: mientras sea así, el teléfono abre un teclado con coma y la tabulación suma un hogar y medio. Es un defecto de cómo se importó la ficha, no del documento entregado. Cambia el tipo de esas siete y no toca el enunciado, el código, el orden, ninguna opción ni ninguna respuesta ya enviada.",
    integersApply: "Pasar las siete a número entero",
    integersApplied: "Las siete piden ahora un número entero. Guarda el borrador y publícalo.",
    integersCurrent: "Las siete piden ya un número entero.",
    integersRefused:
      "Alguna de las siete no es la que se espera en esta copia de la ficha. Revísala antes de cambiar el tipo: media corrección dejaría el mismo apartado contando de dos maneras.",
    integersReason: {
      duplicate_question: "aparece más de una vez",
      unexpected_prompt: "el enunciado no es el esperado",
      unexpected_type: "no pide hoy un número con decimales",
    },
    coordinatesTitle: "Coordenadas: X e Y por separado",
    coordinatesHint:
      "La hoja entregada imprime un solo espacio para el par y no dice cuál va primero, así que el importe lo conservó como una línea. La coordinación ya decidió: X y luego Y. Esto las separa en dos números, conserva que son datos personales de la vivienda y que ambas son opcionales, y no inventa sistema de referencia, zona, datum ni unidad, porque la fuente no declara ninguno. Si se escribe una sola, la ficha pide la otra al enviar; en borrador no molesta. No toca Altitud ni ninguna entrevista ya enviada.",
    coordinatesApply: "Separar en Coordenada X y Coordenada Y",
    coordinatesApplied:
      "Coordenadas es ahora dos números, X y luego Y. Guarda el borrador y publícalo.",
    coordinatesCurrent: "Coordenadas ya está separada en X e Y.",
    coordinatesRefused:
      "La pregunta de coordenadas de esta copia no es la que se espera. Revísala antes de separarla: media separación dejaría un eje sin el otro.",
    coordinatesReason: {
      missing_question: "no está en esta copia de la ficha",
      duplicate_question: "aparece más de una vez",
      unexpected_prompt: "el enunciado no es el esperado",
      code_already_used: "ese código ya está usado para otra pregunta",
      referenced_by_condition: "otra pregunta depende de ella",
    },
    stayReasonTitle: "Motivo de permanencia: vivienda y comercio a la vez",
    stayReasonHint:
      "La hoja imprime dos casillas y no dice cuántas pueden marcarse; el importe eligió una sola. En el corredor hay predios donde la familia vive y atiende una tienda en la misma casa, y obligar a elegir pierde la mitad del hecho al registrarlo. Esto admite marcar las dos. No crea una opción «Ambas» —sería un tercer código que significa lo mismo que los dos juntos y nadie sabría cómo contarlo—, conserva los dos códigos y no toca Años de permanencia.",
    stayReasonApply: "Permitir marcar vivienda y comercio",
    stayReasonApplied:
      "Motivo de permanencia admite ahora una o ambas. Guarda el borrador y publícalo.",
    stayReasonCurrent: "Motivo de permanencia ya admite una o ambas.",
    stayReasonRefused:
      "La pregunta de esta copia no es la que se espera. Revísala antes de cambiarla.",
    stayReasonReason: {
      missing_question: "no está en esta copia de la ficha",
      duplicate_question: "aparece más de una vez",
      unexpected_prompt: "el enunciado no es el esperado",
      unexpected_type: "no es hoy una pregunta de una sola opción",
      unexpected_options: "sus opciones no son Vivienda y Comercio",
    },
    participationTitle: "Participación · Otros: añadir Otras y su detalle",
    participationHint:
      "La fila imprime Padre, Madre e Hijos/hijas, y la familia que genera el ingreso no siempre cabe en esas tres: el esposo, una abuela, un nieto. Quien participa sin ser ninguno de los tres no tiene casilla hoy, y lo que no tiene casilla no se cuenta. Esto añade Otras como cuarta —combinable con las anteriores— y debajo un campo propio para decir cuáles. El campo sólo se exige si Otras está marcada; al desmarcar deja de pedirse y conserva lo escrito. No reutiliza el «Otros (especifique)» de otra sección ni toca las demás filas de participación.",
    participationApply: "Añadir Otras y su especificación",
    participationApplied:
      "Otras y su especificación quedaron añadidas. Guarda el borrador y publícalo.",
    participationCurrent: "Otras y su especificación ya están en esta ficha.",
    participationRefused:
      "La fila de participación de esta copia no es la que se espera. Revísala antes de añadir la opción.",
    participationReason: {
      missing_question: "no está en esta copia de la ficha",
      duplicate_question: "aparece más de una vez",
      unexpected_prompt: "el enunciado no es el esperado",
      unexpected_type: "no es hoy una pregunta de varias opciones",
      unexpected_options: "sus opciones no son Padre, Madre e Hijos/hijas",
      code_already_used: "ese código ya está usado para otra pregunta",
    },
    captureReviewRefused:
      "Las preguntas u opciones de esta copia no coinciden con las de la revisión. Revisa el formulario antes de aplicar los ajustes.",
    saveBeforePublish: "Guarda los cambios del borrador antes de publicar esta versión.",
    title: "Cuestionarios del proyecto",
    downloadExcel: "Descargar preguntas en Excel",
    downloadExcelHint:
      "Incluye las preguntas publicadas, sus opciones, reglas y versiones. Puedes anotar observaciones en el archivo. No contiene respuestas de las entrevistas.",
    downloadExcelEmpty: "El Excel estará disponible cuando haya al menos una ficha publicada.",
    lead: "Aquí se escribe el instrumento con el que se sale a campo. Una versión publicada no vuelve a cambiar: las respuestas ya dadas conservan el cuestionario que se les hizo, y corregir es publicar una versión nueva.",
    readOnly: "Tu rol puede leer los cuestionarios de este proyecto, no escribirlos.",
    cannotPublish:
      "Tu rol puede escribir el cuestionario. Decidir que se le pregunte a la gente es del coordinador del proyecto.",
    newQuestionnaire: "Nuevo cuestionario",
    keyLabel: "Clave",
    keyHint: "Minúsculas y guiones bajos, p. ej. ficha_socioeconomica. No se muestra en pantalla.",
    nameLabel: "Nombre del cuestionario",
    descriptionLabel: "Para qué es",
    create: "Crear cuestionario",
    created: "Cuestionario creado, con su primer borrador.",
    versions: "Versiones",
    questionsCount: "{count} pregunta(s)",
    usedByCampaign: "Con campaña asociada",
    newVersion: "Nueva versión",
    newVersionFrom: "Nueva versión a partir de {version}",
    rename: "Corregir el título",
    renameTitle: "Título operativo",
    renameHint:
      "El nombre con el que este producto llama a la ficha, en la web y en el teléfono. No forma parte de la definición: corregirlo no toca ninguna pregunta, ninguna opción, ningún denominador ni ninguna respuesta ya enviada. Se pone al día también en las campañas sin cerrar que la reparten; una campaña cerrada conserva el nombre con el que cerró.",
    renameSave: "Guardar el título",
    renamed: "Título puesto al día",
    renameSame: "El título ya era ése",
    draftOpened: "Borrador {version} abierto.",
    draftAlready: "Este cuestionario ya tiene un borrador abierto.",
    edit: "Editar",
    preview: "Ver como se lee",
    editing: "Borrador {version}",
    viewing: "Publicada {version}",
    publish: "Publicar esta versión",
    publishing: "Publicando…",
    published: "Versión {version} publicada. Ya no puede modificarse.",
    publishWarning:
      "Al publicar, esta definición queda fija. Revisa los enunciados y las opciones antes de continuar.",
    addQuestion: "Añadir pregunta",
    removeQuestion: "Quitar",
    moveUp: "Subir",
    moveDown: "Bajar",
    noQuestions: "Este borrador todavía no tiene preguntas.",
    questionCode: "Código",
    questionCodeHint: "Estable: es lo que apunta una respuesta y por lo que agrupa la tabulación.",
    questionPrompt: "Enunciado",
    questionHelp: "Ayuda",
    questionType: "Tipo",
    questionRequired: "Obligatoria",
    questionSensitivity: "Clasificación del dato",
    questionSection: "Encabezado",
    sectionHint:
      "Sólo agrupa preguntas en pantalla. No cambia ningún código, ninguna opción ni ningún denominador.",
    options: "Opciones",
    addOption: "Añadir opción",
    optionCode: "Código",
    optionLabel: "Etiqueta",
    removeOption: "Quitar opción",
    languageTab: "Idioma",
    canonicalLanguage: "Español (definición)",
    secondLanguage: "Inglés",
    secondLanguageNote:
      "Un idioma está completo o no está: si esta versión declara inglés, cada enunciado, cada ayuda de encabezado y cada etiqueta de opción tienen que estar escritos en inglés antes de publicar.",
    previewIn: "Leer en",
    previewEmpty: "No hay nada que leer todavía.",
    noSection: "Sin encabezado",
    noDraft: "Este cuestionario no tiene ningún borrador abierto.",
    immutableNote:
      "Publicada: esta definición ya no cambia. Para corregirla, abre una versión nueva a partir de ella.",
  },

  pgas: {
    title: "Plan de Manejo Ambiental y Social",
    notImported:
      "Este proyecto todavía no tiene cargado el capítulo del plan de manejo. Cuando se cargue, aquí aparecen sus planes, programas y medidas tal como los redactó la consultora.",
    countNote: "{plans} planes · {measures} medidas",
    intro:
      "Este es el plan que propone el estudio, leído del capítulo que entregó la consultora. EIA Studio no registra aquí su ejecución ni su cumplimiento: muestra qué medidas contiene, qué declara cada una y qué deja en blanco.",
    sourceLine: "Fuente: {file} · {measures} medidas en {plans} planes · ",
    viewProvenance: "Ver origen del dato",
    onePlanWithoutCode: "Un plan del capítulo no trae código: ",
    plansWithoutCode: "{count} planes del capítulo no traen código: ",
    headingVariants:
      "El capítulo nombra {count} columna(s) de más de una forma: {variants}. Se conservan tal como aparecen en el documento.",
    planNote: "{programmes} programa(s) · {measures} medida(s)",
    complete:
      "Las {count} medidas declaran indicador, medio de verificación, responsable, frecuencia y plazo.",
    gap: "{count} de {total} medidas no indican {field}",
    noProgramme: "Medidas sin programa declarado",
    aspect: "Aspecto ambiental",
    impact: "Impacto identificado",
    indicator: "Indicador",
    verification: "Medio de verificación",
    responsible: "Responsable",
    frequency: "Frecuencia",
    deadline: "Plazo",
    documentNumber: "N° del documento:",
    studioCode: "Código EIA Studio: {code}",
    columnsSummary: "Cómo nombra este plan sus columnas",
    columnsBody:
      "Los rótulos de arriba están normalizados para poder leer el plan. El capítulo, en este plan, escribe: {columns}. Se conserva tal cual en el dato almacenado.",
    footnote:
      "El «N° del documento» reproduce la numeración del capítulo, incluidas las repeticiones. El «Código EIA Studio» lo genera este producto para poder referenciar una medida; no es una referencia de la consultora.",
    field: {
      indicator: "indicador",
      verification: "medio de verificación",
      responsible: "responsable",
      frequency: "frecuencia",
      deadline: "plazo",
    },
  },
  portfolio: {
    newProject: "Nuevo proyecto",
    newProjectLead:
      "Crear el proyecto es la primera mitad; la segunda es prepararlo en «Preparar proyecto», que es donde se carga su información.",
    newProjectName: "Nombre del proyecto",
    newProjectSlug: "Identificador en la URL",
    newProjectSlugHelp:
      "Minúsculas, números y guiones. Aparece en la dirección del proyecto y no se cambia después.",
    newProjectProfile: "Perfil",
    newProjectProfileHelp: "Decide qué módulos tiene el proyecto. Se copia al crearlo.",
    newProjectSubmit: "Crear proyecto",
    newProjectCreating: "Creando…",
    newProjectCreated: "Proyecto {name} creado.",
    newProjectUnknownProfile: "Ese perfil no existe en esta versión del producto.",
    title: "Cartera de proyectos",
    projectsActive: "{count} proyectos activos",
    projectActive: "{count} proyecto activo",
    profileLine: "perfil {profile}",
    metricsRestrictedTitle: "Solo administración de proyectos",
    metricsRestrictedBody:
      "Tu rol {role} administra esta organización pero no incluye acceso a los datos operativos de los proyectos. Necesitas una asignación en el proyecto para ver sus cifras.",
    emptyTitle: "Aún no hay proyectos en esta organización",
    emptyBody: "Crea uno desde una plantilla de perfil o importa geometría, predios y encuestas.",
    moreEmptyTitle: "Aún no hay más proyectos en esta organización",
    moreEmptyBody:
      "Crea uno desde una plantilla de perfil o importa geometría, predios y encuestas existentes.",
    openCommandCenter: "Abrir el centro de control",
    attentionTitle: "Atención requerida",
    activityTitle: "Actividad reciente",
    activityCaption: "Actividad reciente de la organización",
    modulesTitle: "Módulos activos",
    modulesBody:
      "Lo que esta organización tiene contratado y encendido. Un módulo apagado no aparece en el menú y tampoco se abre escribiendo su dirección.",
  },
  commandCenter: {
    targetDate: "Fecha objetivo",
    projection: "Proyección",
    projectRole: "Rol en el proyecto",
    implicitAccess: "{role} · acceso implícito",
    lastUpdated: "Última actualización",
    scenarioCutoff: "Fecha de corte del escenario",
    scenarioBadge: "Escenario demo · fecha de corte: {date}",
    delayChip: "Retraso proyectado {days}",
    profileLine: "perfil {profile}",
    noMetricsTitle: "Sin métricas todavía",
    noMetricsBody: "Cuando el equipo registre avance, el control de ejecución aparecerá aquí.",
    executionControl: "Control de ejecución",
    executionNote:
      "Universo, levantamientos y consulta son cifras reales del estudio; el resto son métricas operativas de demostración, fijadas a la fecha de corte del escenario.",
    forecastTitle: "Proyección operativa",
    forecastNote: "cálculo aritmético sobre el ritmo observado · sin modelo predictivo",
    forecastStatementLate:
      "Al ritmo de los últimos {days} días, el levantamiento concluiría {delay} después de la fecha objetivo.",
    forecastStatementEarly:
      "Al ritmo de los últimos {days} días, el levantamiento concluiría {delay} antes de la fecha objetivo.",
    forecastStatementOnTime:
      "Al ritmo de los últimos {days} días, el levantamiento concluiría el mismo día de la fecha objetivo.",
    currentRate: "Ritmo actual",
    requiredRate: "Ritmo necesario",
    perDay: "pred/día",
    activeTechnicians: "Técnicos activos",
    ofAssigned: "de {count} asignados",
    pending: "Pendientes",
    parcelsUnit: "predios",
    completionsPerDay: "Levantamientos por día · últimos {days} días",
    completionsPerDayLabel: "Levantamientos por día, últimos {days} días",
    assumptions: "Supuestos:",
    algorithmVersion: "Versión del cálculo:",
    attentionTitle: "Requiere atención hoy",
    attentionCount: "{count} elementos",
    attentionEmpty:
      "Nada requiere atención hoy. Esto no sustituye la revisión técnica del expediente.",
    activityTitle: "Actividad reciente",
    activityCaption: "Actividad reciente del proyecto",
    activityTime: "Hora",
    activityActor: "Actor",
    activityAction: "Acción",
    activityObject: "Objeto",
    consultationTitle: "Consulta significativa",
    consultationComplete: "COMPLETA",
    territoryTitle: "Resumen territorial",
    openGis: "Abrir cartografía",
    parcelsInCorridor: "predios en el corredor",
    alignmentLength: " · {km} km de eje",
    mappedArea: "Superficie cartografiada",
    affectedArea: "Afectación estimada",
    withoutGeometry:
      "{without} de {total} predios aún no tienen geometría; las superficies de arriba sólo cubren los que sí la tienen.",
    fieldCampaignTitle: "Campaña de campo en curso",
    openField: "Abrir el trabajo de campo",
    formsSubmitted: "fichas enviadas · {campaign}",
    assignments: "Asignaciones",
    completed: "Completadas",
    fieldCampaignNote:
      "Operación de demostración en curso. No forma parte de las encuestas socioeconómicas del estudio concluido, que son una cifra histórica agregada del expediente.",
    scopeTitle: "Alcance de esta fase",
    scopeBody:
      "Los instrumentos del proyecto y los hallazgos de calidad llegan con los módulos de campo y control de calidad. No se muestran cifras inventadas en su lugar.",
  },
  actions: {
    noSurfaceAccess: "No tienes acceso a esta superficie.",
    campaignNotActivatableClosed:
      "Esta campaña está cerrada. Una campaña cerrada no se reabre: para seguir levantando información se abre una nueva.",
    campaignNotActivatableVersionNotPublished:
      "El cuestionario de esta campaña todavía no está publicado. Sólo se captura contra una versión publicada, porque un borrador aún puede cambiar bajo las respuestas ya dadas.",
    campaignNotActivatableNoAssignments:
      "Esta campaña no tiene predios asignados, así que no se le ha pedido trabajo a nadie. Asigna al menos un predio y vuelve a activarla.",
    campaignNotActivatableSameInstrument:
      "Este proyecto ya tiene una campaña vigente con esta misma ficha. Ciérrala antes de activar otra, para que la campaña que se ejecutó conserve su propio registro. Las campañas de las demás fichas no se ven afectadas.",
    noAssignmentAccess: "No tienes acceso a esta asignación.",
    noVisitAccess: "No tienes acceso a esta visita.",
    checkPayload: "Revisa los datos enviados.",
    checkForm: "Revisa los datos del formulario.",
    checkQuestion: "Revisa la pregunta enviada.",
    qualityRun: "Revisión ejecutada: {parts}.",
    qualityCreated: "{count} hallazgo(s) nuevo(s)",
    qualityUpdated: "{count} actualizado(s)",
    qualityReopened: "{count} reabierto(s)",
    qualitySkipped: "{count} regla(s) sin datos suficientes",
    qualityDecided: "Decisión registrada: {from} → {to}.",
    portalPublishDenied: "Tu rol permite revisar la publicación, pero no publicarla.",
    portalPublishedUnchanged:
      "Publicada la actualización {version}. Dice exactamente lo mismo que la anterior: los datos publicables no han cambiado.",
    portalPublished: "Publicada la actualización {version}. Es lo que el cliente ve desde ahora.",
    socialRunCreated: "Ejecución creada: {queued} respuestas en cola{skipped}.",
    socialRunSkipped: ", {count} omitidas",
    socialAccepted: "Propuesta aceptada y registrada como codificación validada.",
    socialCorrected: "Codificación corregida: {added} añadida(s), {removed} retirada(s).",
    reportNoResponses:
      "No hay respuestas enviadas que reportar. El capítulo se construye sobre fichas enviadas; los borradores de campo no participan en ninguna cifra.",
    reportUnchanged:
      "Versión {version} generada. Los datos no han cambiado desde la versión anterior: el contenido es idéntico.",
    reportGenerated: "Versión {version} generada a partir de los datos validados actuales.",
  },
  provenance: {
    drawerTitle: "ORIGEN DEL DATO",
    regime: "Régimen",
    origin: "Origen",
    transformations: "Transformaciones",
    granularity: "Granularidad",
    validation: "Validación humana",
    method: "Método",
    source: "Fuente",
    capturedAt: "Capturado",
    recordedAt: "Registrado",
    openDrawer: "Ver origen",
    notFoundTitle: "Registro no disponible",
    notFoundBody:
      "No existe un registro de procedencia con ese identificador en este proyecto, o no tienes acceso a él.",
    notApplicable: "No aplica",
    sourceDataset: "Fuente / dataset",
    capturedOrImported: "Capturado / importado",
    recordedIn: "Registrado en EIA Studio",
    derivedFrom: "Calculado a partir de",
  },
  documents: {
    title: "Documentos",
    lead: "El expediente del proyecto y los pasajes que respaldan cada cita.",
    code: "Código",
    documentTitle: "Título",
    kind: "Tipo",
    currentVersion: "Versión vigente",
    passages: "Pasajes",
    assistant: "Asistente documental",
    askPlaceholder: "Pregunta sobre el expediente del proyecto",
    ask: "Preguntar",
    searchStrategy: "Búsqueda léxica sobre el texto del expediente",
    noDocuments: "Todavía no hay documentos en este proyecto.",
    upload: "Cargar documento",
    uploading: "Cargando…",
    processing: "Procesando",
    ready: "Listo",
    requiresOcr: "Requiere OCR",
    failed: "Falló el procesamiento",
    uploadedNotProcessed: "Cargado · aún no indexado",
    uploadTitle: "Cargar un documento",
    uploadNote: "PDF (hasta {pdf}) o DOCX (hasta {docx})",
    uploadLead:
      "El archivo se carga tal como llega y queda como una versión del documento. Cargado no es procesado: el texto se extrae después, y hasta entonces la versión no tiene pasajes que citar.",
    uploadTarget: "¿A qué documento pertenece?",
    uploadTargetNew: "Es un documento nuevo",
    uploadTargetExisting: "Es una versión nueva de un documento existente",
    uploadExistingLabel: "Documento",
    uploadCode: "Código",
    uploadCodeHelp: "Un identificador de este proyecto, por ejemplo DOC-014.",
    uploadTitleField: "Título",
    uploadKind: "Tipo",
    uploadFile: "Archivo",
    uploadPrivacy: "Datos personales",
    uploadPrivacyHelp:
      "Lo declara quien carga el archivo; el sistema no lo deduce. Solo un documento declarado sin datos personales puede salir hacia un proveedor de modelos.",
    uploadSourceDate: "Fecha del documento",
    uploadSourceDateHelp: "La que trae el documento, si se conoce.",
    uploadSourceNote: "Procedencia",
    uploadSourceNoteHelp: "De dónde viene este archivo y quién lo entregó.",
    uploadSubmit: "Cargar",
    uploadStored: "Cargado como versión {version}. Queda pendiente de procesar.",
    uploadSameContent:
      "Este archivo ya es la versión {version} de este documento. No se creó una versión nueva.",
    uploadTransferFailed:
      "El archivo no llegó al almacenamiento. No se registró ninguna versión; se puede volver a intentar.",
    uploadNeedsFile: "Selecciona un archivo.",
    storageUnavailable:
      "En este entorno no se pueden cargar archivos: el almacenamiento de objetos no está configurado. El resto del expediente funciona igual.",
    storageUnavailableWho:
      "Es configuración del entorno, no un permiso: la activa quien administra el despliegue.",
    privacy: "Datos personales",
    state: "Estado",
    fileSize: "Tamaño",
    originalFilename: "Archivo",
    notProcessedYet:
      "Esta versión se cargó pero todavía no se ha procesado, así que no tiene pasajes que citar.",
    requiresOcrNote:
      "Este PDF no trae texto: son imágenes de páginas. El producto no inventa lo que dicen. El archivo queda disponible para descargar y consultar a mano.",
    processingFailedNote: "El procesamiento no pudo completarse. El archivo cargado sigue intacto.",
    requeue: "Procesar de nuevo",
    requeueing: "Encolando…",
    requeued: "En cola para procesar. El trabajador lo tomará en cuanto pueda.",
    alreadyQueued: "Ya estaba en cola.",
    queuedNote: "En cola para procesar; todavía no tiene pasajes que citar.",
    processingNote: "Procesando en este momento.",
    download: "Descargar original",
    downloadNote:
      "Se abre un enlace temporal firmado por el proveedor de almacenamiento. Caduca en minutos y la descarga queda registrada.",
    noOriginal:
      "Esta versión no tiene archivo: su texto se transcribió a mano del expediente, y el PDF original nunca entró al sistema.",
    projectDocuments: "Documentos del proyecto",
    documentsNote: "{documents} documento(s) · {passages} pasajes",
    emptyBody:
      "Este proyecto todavía no tiene documentos cargados. El asistente responde únicamente a partir de ellos, así que no tiene nada que consultar.",
    tableCaption: "Documentos del expediente, por código",
    document: "Documento",
    pages: "Páginas",
    ofVersions: " de {count}",
    detailNote: "{kind} · {pages} página(s) · {passages} pasajes",
    supersededNote:
      "Esta es una versión anterior del documento. Se conserva porque las citas hechas contra ella siguen apuntando a estas palabras; la versión vigente puede decir otra cosa.",
    chunkingNote:
      "Los pasajes son la unidad que una cita nombra; no cambian mientras exista esta versión.",
    chunkingStrategy: "Segmentación",
    passagesNote: "En el orden en que aparecen en el documento",
    passage: "Pasaje {number}",
    passagePage: " · p. {page}",
    passagePages: " · pp. {from}–{to}",
    passageSection: " · {section}",
    assistantTitle: "Consulta al expediente",
    assistantNote: "Responde únicamente con pasajes de los documentos del proyecto",
    assistantLead:
      "El asistente no responde de memoria: busca en los documentos de este proyecto y cita el pasaje exacto, con su documento, su versión y su página. Si no encuentra evidencia, lo dice.",
    questionLabel: "Pregunta al expediente",
    questionPlaceholder: "¿Cuántos predios afectados declara el expediente?",
    searching: "Buscando…",
    consult: "Consultar",
    citationPassage: " · pasaje {number}",
    retrievalStrategy: {
      "full-text": "Búsqueda léxica",
    },
    retrievalStrategyHelp: {
      "full-text":
        "Los pasajes se seleccionan por las palabras que contienen, no por su significado. Una pregunta formulada con otras palabras que el documento puede no encontrar nada, aunque el documento lo diga.",
    },
    review: {
      title: "Revisión asistida",
      lead: "Un modelo lee pasajes del expediente y propone qué podría querer revisar un especialista. No detecta nada: propone, y una persona decide.",
      distinction:
        "Esto no es el Control de consistencia. Allí una regla determinista compara dos valores y el resultado se puede rehacer a mano. Aquí un modelo sugiere, y ninguna sugerencia entra en un informe hasta que un especialista la acepta.",
      lensLabel: "Enfoque de la revisión",
      lensHelp:
        "Cada enfoque busca un tipo de contraste y se limita a él. No existe una revisión general del estudio.",
      run: "Iniciar revisión",
      running: "Iniciando…",
      runsTitle: "Revisiones realizadas",
      runsCaption: "Revisiones asistidas de este proyecto, de la más reciente a la más antigua",
      runStarted:
        "Revisión en cola sobre {sources} documento(s). Los candidatos aparecerán aquí cuando termine.",
      runStatus: "Estado",
      runLens: "Enfoque",
      runSources: "Documentos",
      runPassages: "Pasajes",
      runCandidates: "Candidatos",
      runRefused: "Descartados por el sistema",
      runRefusedHelp:
        "Candidatos que el modelo devolvió y que no se guardaron: citaban un pasaje que no recibieron, o usaban lenguaje que este producto no admite. Se cuentan en lugar de ocultarse.",
      runModel: "Modelo",
      runWhen: "Fecha",
      noRuns: "Todavía no se ha hecho ninguna revisión asistida en este proyecto.",
      status: {
        QUEUED: "En cola",
        PROCESSING: "Procesando",
        COMPLETED: "Terminada",
        FAILED: "Falló",
      },
      emptyReason: {
        NO_PASSAGES:
          "La búsqueda no encontró pasajes para este enfoque, así que no se consultó a ningún modelo. No hay nada que proponer.",
        NO_CANDIDATES: "El modelo no propuso nada para este enfoque.",
      },
      candidatesTitle: "Candidatos generados por IA",
      candidatesLead:
        "Cada uno es una sugerencia con los pasajes en que se apoya. Ninguno afirma que algo esté mal.",
      noCandidates: "Todavía no hay candidatos.",
      candidate: "Candidato generado por IA",
      observation: "Lo observado",
      suggestedCheck: "Qué se podría verificar",
      evidence: "Pasajes citados",
      support: {
        TWO_SIDED: "Dos fuentes contrapuestas",
        SINGLE_SOURCE: "Una sola fuente",
      },
      supportHelp: {
        TWO_SIDED:
          "El candidato señala dos pasajes que no coinciden. Puede aceptarse como observación para el expediente.",
        SINGLE_SOURCE:
          "El candidato se apoya en un único pasaje, así que no muestra una discrepancia entre dos fuentes. Se puede descartar, pero no aceptar.",
      },
      role: {
        SOURCE_A: "Fuente A",
        SOURCE_B: "Fuente B",
        CONTEXT: "Contexto",
      },
      state: {
        PROPOSED: "Propuesto por IA",
        ACCEPTED: "Aceptado por especialista",
        DISMISSED: "Descartado por especialista",
      },
      decide: "Decidir",
      accept: "Aceptar",
      dismiss: "Descartar",
      reopen: "Reabrir",
      justification: "Justificación",
      justificationHelp:
        "Queda registrada, atribuida y permanente. Una decisión no se edita: un cambio de opinión es otra decisión.",
      justificationTooShort: "La justificación es obligatoria (mínimo 12 caracteres).",
      submitDecision: "Registrar decisión",
      decisionsTitle: "Decisiones",
      decidedBy: "{decision} · {when}",
      acceptRefusedSingleSource:
        "Este candidato se apoya en un solo pasaje. Aceptarlo afirmaría una discrepancia entre dos fuentes que no se ha mostrado.",
      corpusTitle: "Documentos revisados",
      corpusNote:
        "La revisión lee la versión vigente de cada documento. Una versión anterior se conserva para que las citas hechas contra ella sigan resolviendo, pero no se revisa.",
      refusedTitle: "Revisión rechazada",
      refusedLead:
        "No se envió nada a ningún modelo. La revisión se rechaza completa en lugar de omitir los documentos bloqueados: informar sobre menos de lo que se pidió, sin decirlo, sería peor que no revisar.",
      refusedReason: {
        PRIVACY_NOT_AI_SAFE: "declarado con datos personales o pendiente de revisión",
        CONTAINS_PII: "marcado como documento con datos personales",
        NOT_READABLE: "todavía no tiene texto procesado",
      },
      refusedDocument: "{code}: {reason}",
      unavailable: {
        NOT_CONFIGURED:
          "La revisión asistida no está configurada en este entorno. El resto de Documentos funciona igual.",
        FAKE_REFUSED_IN_PERSISTENT_ENVIRONMENT:
          "Este entorno tiene configurado el revisor determinista de pruebas, que no puede ejecutarse aquí: sus candidatos serían indistinguibles de los de un modelo real.",
        BLOCKED_EXTERNAL_CONFIG:
          "El proveedor de modelos no está disponible: falta configuración externa. No se sustituye por un revisor simulado.",
      },
      lens: {
        numerical_consistency: "Cifras entre documentos",
        dates_chronology: "Fechas y cronología",
        project_identity: "Identidad del proyecto",
        locations_institutions: "Lugares e instituciones",
        social_conclusions_support: "Conclusiones sociales y su respaldo",
        management_plan_application_area: "Plan de manejo y lugar de aplicación",
        general_cross_document: "Contraste general entre documentos",
      },
    },
    narrativeUnavailable: {
      no_evidence:
        "No se encontraron pasajes del expediente relacionados con esta pregunta. El asistente responde únicamente a partir de los documentos del proyecto: cuando no hay evidencia, no hay respuesta.",
      generator_unavailable: "El generador de texto no está disponible en este entorno.",
      not_configured:
        "La redacción asistida no está configurada en este entorno, así que no se genera un párrafo. Los pasajes citados son la evidencia y se muestran completos.",
      fake_refused:
        "Este entorno tiene configurado el generador determinista de pruebas, que no puede ejecutarse aquí: su texto sería indistinguible del de un modelo real. Los pasajes citados son la evidencia y se muestran completos.",
      blocked_external_config:
        "El proveedor de modelos no está disponible: falta configuración externa. No se sustituye por un generador simulado. Los pasajes citados son la evidencia y se muestran completos.",
    },
  },
  templates: {
    title: "Plantillas del entregable",
    lead: "Los formatos .docx de la consultora, versionados, validados y activados antes de generar nada.",
    notAvailable: "Dato no disponible",
    distinction:
      "Una plantilla se rellena con datos validados del proyecto. Lo que el proyecto no tiene no se rellena con cero: se marca como dato no disponible, y si es un campo sin el cual el documento no puede ser honesto, no se genera el documento.",
    noTemplates: "Todavía no hay plantillas en este proyecto.",
    code: "Código",
    name: "Nombre de la plantilla",
    kind: "Tipo",
    purpose: "Para qué sirve",
    kindLabel: {
      cover: "Carátula",
      chapter: "Capítulo",
      annex: "Anexo",
    },
    versions: "Versiones",
    versionLabel: "Versión",
    locale: "Idioma",
    state: "Estado",
    uploadedAt: "Cargada",
    stateLabel: {
      UPLOADED: "Cargada · sin leer",
      VALIDATED: "Leída · sin activar",
      ACTIVE: "Activa",
      SUPERSEDED: "Sustituida",
    },
    localeLabel: {
      "es-EC": "Español (Ecuador)",
      en: "Inglés",
    },
    localeNote:
      "El español y el inglés son versiones distintas de la misma plantilla, nunca una traducción automática de la otra: el registro y la redacción legal de un entregable son de quien lo firma.",
    newTemplate: "Registrar una plantilla",
    newTemplateLead:
      "Primero se registra el nombre y para qué sirve; después se carga el archivo como versión.",
    codeHelp: "Un identificador de este proyecto, por ejemplo TPL-CARATULA.",
    purposeHelp: "En las palabras de la consultora. No se genera ni se traduce.",
    create: "Registrar",
    created: "Plantilla {code} registrada. Ya se le puede cargar una versión.",
    uploadVersion: "Cargar una versión",
    uploadVersionLead:
      "Un .docx. No se aceptan .doc ni .docm: un archivo con macros no entra, se llame como se llame.",
    uploadTemplateField: "Plantilla a versionar",
    uploadFile: "Archivo .docx",
    uploadLocale: "Idioma de esta versión",
    upload: "Cargar versión",
    uploading: "Cargando…",
    uploaded: "Cargada como {version}. Revisa los marcadores antes de activarla.",
    uploadAnswered: "Este archivo ya era la versión {version} de esta plantilla en este idioma.",
    uploadFailed: "El archivo no llegó al almacenamiento. No se registró ninguna versión.",
    needsFile: "Selecciona un archivo .docx.",
    manifestTitle: "Marcadores encontrados",
    supported: "Reconocidos",
    unknown: "No reconocidos",
    required: "Obligatorios",
    containers: "Repeticiones",
    tagCount: "{count} marcador(es) en total",
    unknownBlocks:
      "Mientras haya marcadores no reconocidos la versión no se puede activar. No se ignoran ni se imprimen en blanco: un documento con un hueco donde su autor esperaba una cifra es peor que un error.",
    vocabularyTitle: "Vocabulario disponible",
    vocabularyLead:
      "Los únicos marcadores que este producto sustituye. Cada uno nombra un dato determinista o validado; no hay marcadores de datos personales, propuestas de IA ni identificadores internos.",
    vocabularySourceFor: {
      "project.name": "El nombre corto con el que se navega el proyecto.",
      "project.official_title": "El título del estudio, tal como consta en su portada.",
      "project.locality": "La línea de ubicación del proyecto.",
      "project.programme_reference": "El programa al que pertenece el estudio.",
      "territory.corridor_length_km": "Una medición registrada, con su ficha de procedencia.",
      "territory.parcel_universe": "El universo confirmado de predios, no el estimado.",
      "social.surveys_complete": "Fichas enviadas, contadas de forma determinista.",
      "social.consultation_participants": "La asistencia tal como la registra el acta.",
      "pgas.plans": "Planes del Plan de Manejo, de la importación vigente.",
      "pgas.programmes": "Programas distintos entre las medidas de la importación vigente.",
      "pgas.measures": "Medidas del Plan de Manejo, de la importación vigente.",
      "generation.date": "El momento en que se generó el documento; nunca la fecha del estudio.",
      "generation.locale": "El idioma en que se generó, para que el lector sepa qué versión tiene.",
      "generation.draft_banner":
        "Un texto de este producto: «BORRADOR — NO ES UN ENTREGABLE APROBADO». La plantilla debe incluirlo.",
    },
    vocabularyKey: "Marcador",
    vocabularySource: "De dónde sale",
    vocabularyAbsence: "Si no hay dato",
    absenceLabel: {
      BLOCKS: "No se genera el documento",
      DECLARED: "Se imprime «Dato no disponible»",
    },
    validationError: "No se pudo leer el archivo: {error}",
    revalidate: "Volver a leer",
    revalidated: "Archivo leído de nuevo.",
    activate: "Activar",
    activating: "Activando…",
    activated: "Versión activada. Ya se pueden generar documentos con ella.",
    activateHelp:
      "Activar es una decisión sobre el estudio, no un hecho sobre el archivo: desde ese momento un entregable puede nombrarla y la versión queda congelada.",
    generate: "Generar documento",
    generating: "Generando…",
    generated: "Documento generado. Es un borrador y lo dice en su portada.",
    generatedTitle: "Documentos generados",
    generatedLead:
      "Cada uno conserva de qué plantilla, de qué versión y con qué datos se hizo. No se editan: volver a generar produce otro.",
    noGenerated: "Todavía no se ha generado ningún documento.",
    generatedAt: "Generado",
    generatedTemplate: "Plantilla",
    generatedSize: "Tamaño",
    generatedAbsent: "Datos no disponibles",
    generatedAbsentNote:
      "Marcadores que se imprimieron como «Dato no disponible» porque el proyecto no tiene ese dato.",
    download: "Descargar",
    downloadNote:
      "Se abre un enlace temporal firmado por el proveedor de almacenamiento. Caduca en minutos y la descarga queda registrada.",
    draftBanner: "BORRADOR — NO ES UN ENTREGABLE APROBADO",
    draftNote:
      "Todo documento generado lleva este aviso, y la plantilla tiene que incluir el marcador que lo imprime. No existe un flujo de aprobación en este producto.",
    storageUnavailable:
      "En este entorno no se pueden cargar plantillas: el almacenamiento de objetos no está configurado.",
  },
  reports: {
    title: "Informes",
    draftBanner: "Borrador, no entregable.",
    generate: "Generar versión",
    generating: "Generando…",
    noVersions: "Todavía no se ha generado ninguna versión",
    versionsCount: "{count} versión(es)",
    draftBannerFull:
      "Borrador, no entregable. Cada versión se construye a partir de datos validados — tabulación determinista, codificaciones validadas por especialista, hallazgos de consistencia decididos y documentos citados por versión — y ninguna afirmación constituye una conclusión normativa. Las propuestas automáticas sin validar no entran en ninguna cifra.",
    immutableNote:
      "Una versión no se edita. Cuando cambian los datos validados se genera una versión nueva, y la anterior conserva exactamente lo que decía.",
    versionsCaption: "Versiones del capítulo social",
    generatedAt: "Generada",
    questionnaire: "Cuestionario",
    figures: "Cifras",
    narrative: "Redacción",
    downloadColumn: "Descarga",
    current: " · vigente",
    noNarrative: "sin redacción",
    download: "Descargar",
    versionTitle: "Capítulo social · {version}",
    versionNote: "Cuestionario {questionnaire} · {facts} cifras",
    downloadDocx: "Descargar .docx",
    draftShort:
      "Borrador, no entregable. Ninguna afirmación de esta versión constituye una conclusión normativa.",
    supersededNote:
      "Esta es una versión anterior. Se conserva porque dice lo que decía cuando se generó; la versión vigente puede decir otra cosa.",
    regimesPresent: "Regímenes presentes: {regimes}.",
    narrativeModel: " Redacción asistida: {model}.",
    noNarrativeModel:
      " Sin redacción asistida: las cifras y sus fuentes son el contenido de esta versión.",
    restrictedData: "los borradores de informe del proyecto",
    sourceKind: {
      metric: "Cálculo determinista",
      human_review: "Codificación validada por especialista",
      quality_finding: "Hallazgo de consistencia",
      document_chunk: "Pasaje citado del expediente",
      provenance: "Registro de procedencia",
    },
    sourceMetric: "{label} · {metric} — {method}",
    sourceHumanReview: "{label} · {reviews} codificación(es) validada(s), taxonomía {taxonomy}",
    sourceFinding: "{label} · {code} ({state})",
    sourceDocument: "{label} · {code} {version}{page}",
    sourcePage: " · p. {page}",
    sourceProvenance: "{label} · {regime} · {transformations}",
  },
  portal: {
    editorial: {
      surface: "Presentación pública",
      lead: "La página que cualquiera puede leer sobre esta vía. La escribe y la revisa una persona; este producto no genera ni completa su texto.",
      draft: "Borrador",
      preview: "Vista previa",
      save: "Guardar borrador",
      saving: "Guardando…",
      saved: "Borrador guardado. No se ha publicado nada.",
      publish: "Publicar",
      publishing: "Publicando…",
      published: "Publicada la versión {version}. Ya es visible para cualquiera con el enlace.",
      withdraw: "Retirar del público",
      withdrawing: "Retirando…",
      withdrawn:
        "Retirada. La página deja de servirse; una copia ya descargada no se puede recuperar.",
      withdrawReason: "Motivo de la retirada",
      withdrawReasonHelp: "Queda registrado. Mínimo ocho caracteres.",
      nothingPublished: "Todavía no hay nada público.",
      publicSince: "Versión {version}, pública desde {date}",
      publicUrl: "Dirección pública",
      headline: "Titular",
      subheadline: "Bajada",
      summarySection: "Resumen gerencial",
      findings: "Hallazgos",
      implications: "Implicaciones",
      measures: "Medidas y próximos pasos",
      accountable: "Responsable",
      asOf: "Fecha",
      sources: "Fuentes y versiones",
      sourcesHelp:
        "Texto que escribe quien redacta. No es una cita que este producto haya resuelto.",
      sections: "Secciones",
      sectionTitle: "Título de la sección",
      sectionBody: "Texto",
      addSection: "Añadir sección",
      removeSection: "Quitar",
      moveUp: "Subir",
      moveDown: "Bajar",
      team: "Equipo técnico",
      documents: "Presentaciones y documentos",
      noPermission: "Tu rol no incluye editar la presentación pública.",
      conflict:
        "Alguien más guardó esta página mientras la editabas. Recarga para ver su versión antes de volver a guardar.",
      profileSaved: "Perfil público guardado.",
      profile: "Perfil público de la consultora",
      profileLead:
        "El nombre y el encargo que ve quien abre la portada. Lo configura quien administra la organización, no quien edita una vía.",
      profileName: "Nombre público",
      profileEngagement: "Título del encargo",
      profileReadOnly:
        "Sólo lectura: configurarlo es una facultad de la administración de la organización.",
      profileOnly:
        "Administras la organización, no esta vía. El borrador, los archivos y la publicación son de quien trabaja el proyecto.",
      profileSave: "Guardar perfil",
      addFile: "Añadir archivo",
      addFileOfKind: "Añadir {kind}",
      chooseFileOfKind: "Elegir archivo · {kind}",
      fileKindPhoto: "Fotografía",
      fileKindDocument: "PDF",
      fileKindSlides: "Presentación (PPTX)",
      chooseFile: "Elegir archivo",
      uploading: "Subiendo…",
      uploaded: "Subido",
      uploadFailed: "No se pudo subir. No se añadió nada al borrador.",
      altText: "Texto alternativo",
      altTextHelp: "Obligatorio para una fotografía: es lo que lee quien no ve la imagen.",
      caption: "Pie o título",
      removeAsset: "Quitar archivo",
      photoDerivative:
        "Se publica una copia re-codificada, sin metadatos de cámara ni GPS. El original queda privado.",
      addMember: "Añadir integrante",
      memberName: "Nombre",
      memberPosition: "Cargo profesional",
      memberSpeciality: "Especialidad",
      memberBio: "Reseña / experiencia",
      memberPhoto: "Fotografía",
      removeMember: "Quitar integrante",
      noTeam: "Todavía no hay integrantes.",
      noAssets: "Sin archivos.",
      publicPublishedOn: "Publicado el",
      publicSummary: "Resumen gerencial",
      download: "Descargar",
      humanWritten: "Texto redactado y revisado por personas.",
    },
    title: "Portal del cliente",
    clientView: "Vista del cliente",
    publish: "Publicar actualización",
    publishing: "Publicando…",
    history: "Historial de publicaciones",
    prepare: "Preparar actualización",
    notPublished: "No se publica",
    whatClientSees: "Lo que ve el cliente",
    nothingPublished: "Todavía no se ha publicado nada",
    publishFirst: "Publicar la primera actualización",
    portalLead:
      "El portal es una publicación, no un reflejo del workspace. Entre una publicación y la siguiente, lo que el cliente ve no cambia: la consultora decide qué información sale y cuándo. La vista del cliente todavía no está compartida con nadie fuera de la organización.",
    draftCount: "{count} cifra(s) publicable(s)",
    draftLead:
      "Esto es lo que diría una actualización publicada ahora mismo. Se construye a partir de las cifras agregadas verificadas del estudio y de la cartografía publicada; nada se redacta a mano.",
    noPublications: "Sin publicaciones",
    publicationsCount: "{count} publicación(es)",
    historyEmpty:
      "Cuando publiques una actualización aparecerá aquí, con su fecha y quién la publicó. Una publicación no se edita: una corrección es una publicación nueva.",
    historyCaption: "Publicaciones del portal del cliente",
    publishedAt: "Publicada",
    publishedBy: "Publicó",
    figures: "Cifras",
    view: "Ver",
    previewStrip: "Vista previa interna · este enlace aún no está compartido con el cliente",
    clientBrand: "Informe de avance para el cliente",
    noCartography: "No se ha publicado cartografía del proyecto.",
    mapAlignment: "Trazado: {label}.",
    mapAreas: "Áreas delimitadas: {labels}.",
    lastPublished: "Última actualización publicada:",
    summaryTitle: "Resumen del estudio",
    summaryEmpty: "No se ha publicado todavía ninguna cifra de resumen para este estudio.",
    territoryTitle: "Territorio",
    participationTitle: "Participación y componente social",
    participationEmpty: "No se ha publicado todavía información del componente social.",
    managementPlanTitle: "Plan de Manejo Ambiental",
    measureOne: "1 medida",
    measureMany: "{count} medidas",
    followUpTitle: "Seguimiento",
    followUpEmpty: "No se ha publicado todavía información de avance operativo.",
    deliverablesTitle: "Entregables",
    deliverablesEmpty:
      "No hay entregables publicados. Cuando la consultora apruebe un documento para su entrega, aparecerá aquí.",
    noPublicationTitle: "Todavía sin publicaciones",
    noPublicationBody:
      "Todavía no se ha publicado ninguna actualización para este proyecto. La consultora publica una actualización cuando decide qué información compartir.",
    viewingOlder: "Estás viendo una publicación anterior ({version}).",
    backToManagement: "Volver a la gestión de publicaciones",
  },
  vocabulary: {
    mediaSource: {
      camera: "Fotografía tomada",
      gallery: "Imagen elegida",
      file: "Archivo adjuntado",
    },
    tenantRole: {
      OWNER: "Titular de la organización",
      ADMIN: "Administración",
      MEMBER: "Equipo",
    },
    projectRole: {
      COORDINATOR: "Coordinación de proyecto",
      FIELD_GIS_COORDINATOR: "Coordinación de campo y cartografía",
      PROJECT_DATA_MANAGER: "Gestor de información",
      SOCIAL_SPECIALIST: "Especialista social",
      ENVIRONMENTAL_SPECIALIST: "Especialista ambiental",
      GIS_SPECIALIST: "Cartografía / SIG",
      FIELD_TECHNICIAN: "Técnico de campo",
      REVIEWER: "Revisión",
      VIEWER: "Consulta",
      COORDINATOR_GIS: "Coordinación de proyecto y cartografía",
      COORDINATOR_REVIEWER: "Coordinación y revisión",
      SOCIAL_FIELD_SPECIALIST: "Especialista social y técnico de campo",
    },
    /*
     * Keys carry no dots: a lookup walks the dotted path, so `core.projects` would be unreachable.
     * The capability key is mapped to this shape at the call site, exactly as `mobile.commandType`
     * does for the sync protocol's own wire names.
     */
    /*
     * Lo que una negativa dice que un rol **no incluye**, en palabras.
     *
     * `PermissionDenied` lleva la clave que el dominio comprueba —`field.responses.read`,
     * `project.configure`— y hasta ahora esa clave llegaba tal cual a la pantalla: «Tu rol Equipo
     * no incluye **project**», observado en staging el 12 de diciembre de 2026 con una cuenta sin
     * asignación en el proyecto. Es la mitad que faltaba de la corrección de `roleLabel`, y el
     * mismo límite de ADR-025: *un valor almacenado no se muestra; se muestra una etiqueta suya*.
     *
     * Las claves van sin puntos, como en `capability`: la búsqueda recorre la ruta por puntos, así
     * que `field.responses.read` sería inalcanzable. La conversión ocurre en `restrictedLabel`.
     *
     * Dos valores no son permisos y tienen su propia entrada: `tenant` y `project`, que es lo que
     * lanza el constructor del contexto cuando no hay membresía —el caso de esa observación—.
     */
    permission: {
      tenant: "esta organización",
      project: "este proyecto",
      portal_profile_manage: "la presentación pública de la organización",
      tenant_transfer: "la transferencia de la organización",
      tenant_delete: "la eliminación de la organización",
      billing_manage: "la facturación",
      members_manage: "la administración de personas de la organización",
      roles_assign: "la asignación de roles",
      modules_manage: "la activación de módulos",
      templates_manage: "las plantillas de la organización",
      security_manage: "la configuración de seguridad",
      integrations_manage: "las integraciones",
      projects_create: "la creación de proyectos",
      projects_archive: "el archivado de proyectos",
      project_members_manage: "la administración del equipo del proyecto",
      audit_read: "el registro de auditoría",
      portfolio_read: "la cartera de proyectos",
      profile_self: "el perfil propio",
      project_configure: "la configuración del proyecto",
      project_intake_read: "la preparación del proyecto",
      project_intake_write: "la edición de la preparación del proyecto",
      parcels_read: "los predios del proyecto",
      parcels_write: "la edición de los predios",
      geometry_import: "la carga de cartografía",
      field_read: "el trabajo de campo del proyecto",
      field_campaigns_manage: "la administración de campañas de campo",
      field_assignments_manage: "la asignación de trabajo de campo",
      field_assignments_read_own: "las asignaciones propias",
      field_capture: "el levantamiento de fichas en campo",
      field_capture_authorized: "el levantamiento autorizado de fichas propias",
      field_responses_read: "las respuestas individuales de campo",
      field_responses_export: "la descarga de las respuestas de campo",
      field_validate: "la validación de lo levantado en campo",
      field_write: "la edición del trabajo de campo",
      field_instruments_author: "la redacción de formularios",
      field_instruments_publish: "la publicación de formularios",
      field_corrections_request: "la solicitud de correcciones de fichas",
      field_temporary_parcels_review: "la revisión de predios temporales",
      field_socializations_manage: "la administración de socializaciones",
      media_upload: "la carga de fotografías",
      documents_read: "los documentos del expediente",
      documents_write: "la carga de documentos al expediente",
      social_read: "el análisis social",
      social_write: "la codificación del análisis social",
      social_ai_run: "las corridas de codificación asistida",
      social_coding_review: "la validación de codificaciones",
      taxonomy_approve: "la aprobación de la taxonomía",
      quality_read: "el control de consistencia",
      quality_write: "la ejecución del control de consistencia",
      quality_review: "la resolución de hallazgos",
      reports_write: "la generación de informes",
      reports_review: "la revisión de informes",
      deliverables_approve: "la aprobación de entregables",
      portal_preview: "la vista previa del portal del cliente",
      portal_publish: "las publicaciones al portal del cliente",
      portal_editorial_write: "la edición de la presentación pública",
      pii_read: "los datos personales identificados",
      pii_export: "la exportación de datos personales",
      provenance_read: "el origen de los datos",
    },
    capability: {
      core_projects: "Proyectos y planificación",
      core_documents: "Documentos del expediente",
      gis_maps: "Cartografía",
      gis_parcels: "Predios y afectaciones",
      field_surveys: "Trabajo de campo",
      social_analytics: "Análisis social",
      social_ai_coding: "Codificación asistida de respuestas abiertas",
      quality_document_gate: "Control de consistencia",
      quality_rag_assistant: "Asistente del expediente",
      reports_social_generator: "Generación de informes",
      client_portal: "Portal del cliente",
      climate_analytics: "Análisis climático",
      compliance_pma: "Plan de Manejo",
      audit_environmental: "Auditoría ambiental",
    },
    requirement: {
      rule_affectation_count: {
        title: "Número de predios afectados",
        what: "Dos documentos del expediente declaran totales distintos de predios con afectación.",
        whyFlagged:
          "El total de predios afectados sostiene el presupuesto de indemnizaciones y el alcance de la consulta. Dos cifras distintas para el mismo universo hacen que ambas queden en duda.",
        suggestedAction:
          "Contrastar los dos documentos y determinar cuál de las dos cifras rige. Corregir la otra en una nueva versión del documento, dejando constancia del criterio.",
      },
      rule_territorial_institution: {
        title: "Institución ajena al territorio del proyecto",
        what: "El expediente menciona una institución de una jurisdicción distinta a la del proyecto.",
        whyFlagged:
          "Una institución de otra provincia en un documento del expediente sugiere texto reutilizado de otro estudio. Afecta a la validez de lo que ese apartado afirma sobre este territorio.",
        suggestedAction:
          "Verificar si la mención corresponde a este proyecto. Si procede de otro expediente, corregir el apartado y revisar qué más pudo copiarse con él.",
      },
      rule_consultation_planned_vs_actual: {
        title: "Fecha de consulta planificada frente a la realizada",
        what: "La fecha de la consulta que consta en la planificación no coincide con la fecha en que se realizó.",
        whyFlagged:
          "Una diferencia entre lo planificado y lo ejecutado no es por sí misma un problema: los procesos participativos se reprograman. Se señala para que quede trazada y explicada en el expediente, no para calificarla.",
        suggestedAction:
          "Registrar el motivo de la reprogramación y comprobar que la convocatoria y el acta corresponden a la fecha realizada.",
      },
      rule_vulnerability_conclusion: {
        title: "Conclusión sobre grupos vulnerables frente al capítulo social",
        what: "Un documento del expediente concluye que no hay grupos en situación de vulnerabilidad, mientras que el capítulo social del mismo expediente reporta casos.",
        whyFlagged:
          "Los dos apartados describen la misma población. Requiere revisión de especialista: puede tratarse de definiciones distintas de vulnerabilidad, de un alcance temporal distinto, o de una conclusión que el capítulo social no sostiene. El sistema no determina cuál.",
        suggestedAction:
          "Revisión interdisciplinaria entre el área social y la legal: contrastar la definición usada en cada documento y dejar constancia del criterio que rige.",
      },
      rule_pgas_place_vs_influence_area: {
        title: "Área de aplicación del plan frente a la cartografía",
        what: "Un plan de manejo declara aplicarse en un área de influencia que la cartografía del proyecto no contiene.",
        whyFlagged:
          "Una medida se ejecuta y se fiscaliza sobre un área concreta. Si el plan la nombra y la cartografía no la delimita, no hay forma de saber dónde debe aplicarse ni de verificar después que se aplicó allí.",
        suggestedAction:
          "Contrastar el capítulo del plan con las capas entregadas: o el plan nombra un área que debe delimitarse, o la cartografía la tiene con otro nombre. Dejar constancia de cuál de las dos rige.",
      },
      rule_project_identity: {
        title: "Identificación del proyecto en el expediente",
        what: "Un identificador del proyecto que consta en el expediente no coincide con el declarado en la ficha del proyecto.",
        whyFlagged:
          "Nombre, ubicación y código identifican el expediente ante la autoridad. Una discrepancia entre documentos del mismo expediente deja sin resolver a qué proyecto se refiere cada uno.",
        suggestedAction:
          "Verificar el identificador correcto con la ficha del proyecto y unificar las menciones en una nueva versión del documento.",
      },
    },
    lifecycle: {
      planning: "En planificación",
      field: "En campo",
      analysis: "En análisis",
      review: "En revisión",
      delivered: "Entregado",
      closed: "Cerrado",
    },
    profile: {
      road_eia_social: "EIA social vial",
    },
    profileDescription: {
      road_eia_social:
        "Corredor vial con predios frentistas, abscisado, ficha socioeconómica por predio, consulta significativa, plan de manejo ambiental y social, y generación de capítulo social.",
    },
    attentionSeverity: {
      high: "Alta",
      medium: "Media",
      low: "Baja",
    },
    parcelStatus: {
      confirmed: "Confirmado",
      estimated: "En verificación",
      not_located: "No localizado",
      excluded: "Excluido",
    },
    parcelStatusNote: {
      confirmed: "Predio frentista confirmado en el universo del estudio",
      estimated: "Geometría estimada; el predio aún no se confirma",
      not_located: "No se pudo ubicar el predio en el corredor",
      excluded: "Fuera del universo de análisis",
    },
    parcelFieldState: {
      answered: "Con ficha",
      correcting: "En corrección",
      assigned: "Asignado",
      unassigned: "Sin asignar",
    },
    layerLegend: {
      REAL_BASE_MAP: "Cartografía base real",
      RECONSTRUCTED_ALIGNMENT: "Eje reconstruido",
      SYNTHETIC_PARCELS: "Predios simulados",
      OFFICIAL_IMPORTED_ALIGNMENT: "Eje vial del estudio",
      OFFICIAL_CADASTRE: "Catastro oficial",
      FIELD_CAPTURED: "Levantado en campo",
      IMPORTED_STUDY_LAYER: "Capa del estudio",
      STUDY_DELIMITED_AREA: "Área delimitada por el estudio",
      PROVISIONAL_ALIGNMENT: "Eje provisional entregado",
      PROVISIONAL_STUDY_PARCELS: "Predios provisionales del estudio",
    },
    layerLegendNote: {
      REAL_BASE_MAP: "hidrografía, poblados y localización general",
      RECONSTRUCTED_ALIGNMENT: "eje aproximado, dibujado hasta recibir el GIS oficial",
      SYNTHETIC_PARCELS: "polígonos generados · no es catastro",
      OFFICIAL_IMPORTED_ALIGNMENT: "eje vial del paquete GIS oficial",
      OFFICIAL_CADASTRE: "capa catastral oficial importada",
      FIELD_CAPTURED: "geometría levantada en campo",
      IMPORTED_STUDY_LAYER: "levantamiento predial del estudio · no es catastro oficial",
      STUDY_DELIMITED_AREA: "área de influencia delimitada por el estudio",
      PROVISIONAL_ALIGNMENT: "eje de una entrega preliminar · no es el eje oficial",
      PROVISIONAL_STUDY_PARCELS: "entrega preliminar · no es catastro oficial",
    },
    sourceTypeNote: {
      REAL_AGGREGATE: "Cifra verificable del expediente, sin datos identificables.",
      RECONSTRUCTED: "Valor derivado de fuentes reales con un método declarado.",
      ANONYMIZED: "Agregado de registros reales, sin identificadores.",
      SYNTHETIC: "Generado para la demostración. No es historia del proyecto.",
    },
    affectationCategory: {
      right_of_way: "Franja de derecho de vía",
      access: "Acceso",
      infrastructure: "Infraestructura",
      crops: "Cultivos",
      other: "Otra",
    },
    /*
     * La etapa en que llegó una entrega y la condición que declaró (ADR-045). Son valores
     * almacenados, así que lo que se muestra es una etiqueta y nunca el valor.
     */
    corridorIntakeStage: {
      AXIS_ONLY: "Sólo el eje",
      PARCELS_INCORPORATION: "Incorporación de predios",
      AXIS_AND_PARCELS: "Eje y predios",
    },
    deliveryCondition: {
      PRELIMINARY_DRAFT: "Borrador preliminar",
      FINAL: "Definitiva",
    },
    chainageMethod: {
      frontage_midpoint: "Punto medio del frente sobre la vía",
      centroid_projection: "Proyección del centroide sobre el eje",
      access_point: "Punto de acceso declarado",
      declared: "Declarada en ficha de campo",
    },
    basemapMode: {
      none: "Sin fondo",
      map: "Mapa",
      satellite: "Satélite",
      terrain: "Relieve",
    },
    reviewDecision: {
      ACCEPTED: "Aceptada",
      CORRECTED: "Corregida",
    },
    regime: {
      HISTORICAL_OBSERVED: "Histórico observado",
      LIVE_OPERATIONAL: "Operacional en vivo",
      DEMO_SIMULATION: "Simulación de demostración",
    },
    origin: {
      FIELD_CAPTURE: "Captura en campo",
      IMPORTED_DOCUMENT: "Documento importado",
      IMPORTED_DATASET: "Dataset importado",
      SYSTEM_GENERATED: "Generado por el sistema",
    },
    transformation: {
      ORIGINAL: "Original",
      RECONSTRUCTED: "Reconstruido",
      DERIVED: "Derivado",
      ANONYMIZED: "Anonimizado",
    },
    granularity: {
      INDIVIDUAL: "Individual",
      AGGREGATE: "Agregado",
    },
    sourceType: {
      REAL_AGGREGATE: "Dato histórico",
      RECONSTRUCTED: "Dato calculado",
      ANONYMIZED: "Agregado sin datos personales",
      SYNTHETIC: "Simulación operativa",
    },
    validationState: {
      VALIDATED: "VALIDADO",
      PARTIAL: "PARCIAL",
      PENDING: "PENDIENTE",
      NOT_REQUIRED: "NO REQUIERE",
      SPECIALIST_REQUIRED: "REQUIERE ESPECIALISTA",
    },
    parcelSide: {
      left: "Izquierdo",
      right: "Derecho",
      both: "Ambos",
    },
    assignmentStatus: {
      PENDING: "Pendiente",
      IN_PROGRESS: "En curso",
      COMPLETED: "Completada",
      CANCELLED: "Cancelada",
    },
    campaignStatus: {
      DRAFT: "Borrador",
      ACTIVE: "En campo",
      CLOSED: "Cerrada",
    },
    visitStatus: {
      IN_PROGRESS: "En curso",
      COMPLETED: "Completada",
    },
    fichaState: {
      UNASSIGNED: "Sin asignar",
      NOT_STARTED: "Sin iniciar",
      DRAFT: "Borrador",
      PENDING_SYNC: "Por sincronizar",
      SUBMITTED: "Enviada",
      NEEDS_ATTENTION: "Requiere atención",
    },
    instanceStatus: {
      IN_PROGRESS: "Borrador",
      SUBMITTED: "Enviada",
    },
    locationOutcome: {
      captured: "Ubicación capturada",
      denied: "Permiso de ubicación denegado",
      unavailable: "Ubicación no disponible en el dispositivo",
      not_attempted: "Ubicación no solicitada",
    },
    offlineMode: {
      disabled: "Sin captura offline",
      optional: "Captura offline opcional",
      required: "Captura offline obligatoria",
    },
    captureChannel: {
      NATIVE_WEB: "Captura web de EIA Studio",
      EIA_FIELD_MOBILE: "EIA Field (aplicación móvil)",
    },
    offlineModeDescription: {
      disabled:
        "El proyecto captura en línea. El canal web de EIA Studio es válido para sus campañas.",
      optional:
        "La captura en línea sigue siendo válida. Un canal con soporte offline puede usarse cuando esté configurado, pero no es obligatorio.",
      required:
        "Una campaña no puede activarse si su canal de captura no declara soporte offline. El canal web de EIA Studio no lo tiene todavía.",
    },
    captureChannelNote: {
      NATIVE_WEB: "Formulario web responsivo. Requiere conexión al enviar; no hay cola offline.",
      EIA_FIELD_MOBILE:
        "Aplicación Android/iOS. Descarga el trabajo asignado, captura sin conexión y sincroniza cuando vuelve la señal; una orden reenviada no duplica nada.",
    },
    questionType: {
      SHORT_TEXT: "Texto corto",
      LONG_TEXT: "Texto largo",
      INTEGER: "Número entero",
      DECIMAL: "Número decimal",
      BOOLEAN: "Sí / No",
      SINGLE_CHOICE: "Opción única",
      MULTI_CHOICE: "Opción múltiple",
      DATE: "Fecha",
    },
    /*
     * Una clasificación, no una autorización: nada en el producto concede ni deniega por esto, y
     * marcar una pregunta como sensible no afirma que recogerla sea lícito (SECURITY.md §10a).
     */
    questionSensitivity: {
      NON_PERSONAL: "Sin datos personales",
      PERSONAL: "Dato personal",
      SENSITIVE: "Dato sensible",
    },
    documentKind: {
      report: "Informe",
      annex: "Anexo",
      minutes: "Acta",
      plan: "Plan",
      legal: "Componente legal",
      other: "Otro",
    },
    textSource: {
      RECONSTRUCTED_EXCERPT: "Extracto reconstruido del expediente",
      PLAIN_TEXT: "Texto plano cargado",
      PDF_TEXT: "Texto extraído de un PDF",
      DOCX_TEXT: "Texto extraído de un DOCX",
      PENDING_EXTRACTION: "Sin procesar",
    },
    documentProcessing: {
      UPLOADED: "Cargado",
      QUEUED: "En cola",
      PROCESSING: "Procesando",
      READY: "Listo",
      REQUIRES_OCR: "Requiere OCR",
      FAILED: "Falló",
    },
    documentPrivacy: {
      NO_PERSONAL_DATA_KNOWN: "Sin datos personales identificados",
      CONTAINS_PERSONAL_DATA: "Contiene datos personales identificados",
      REVIEW_REQUIRED: "Requiere revisión",
    },
    mediaKind: {
      parcel: "Predio",
      affectation: "Afectación",
      access: "Acceso",
      other: "Otra",
      sketch: "Croquis",
    },
    mediaState: {
      PENDING_UPLOAD: "Pendiente de subida",
      UPLOADING: "Subiendo",
      UPLOADED: "Subida",
      FAILED: "Falló la subida",
    },
    /*
     * Por qué una fotografía sigue en el teléfono. Ninguna de estas palabras afirma que algo
     * se haya perdido: el archivo está guardado en los cinco casos.
     */
    mediaHold: {
      delivered: "Registrada en el servidor",
      awaiting_location: "Esperando la ubicación",
      awaiting_visit: "Falta iniciar la visita",
      upload_failed: "No se pudo enviar; se reintenta",
      ready: "Lista para enviarse",
    },
    /*
     * Dónde quedó una entrevista levantada sin predio. «Sin vincular» es una espera legítima, no
     * un error: la entrevista existe y está completa, y lo que falta es la cartografía. Y estar
     * vinculada a la vía es un destino final para una entrevista comunitaria, así que ninguna de
     * las tres palabras reprocha nada a quien la levantó.
     */
    looseLinkState: {
      UNLINKED: "Sin vincular",
      LINKED_TO_ROAD: "Vinculada a la vía",
      LINKED_TO_PARCEL: "Vinculada a un predio",
      LINKED_TO_TEMPORARY_PARCEL: "Vinculada a un predio temporal",
    },
    temporaryParcelState: {
      PENDING_CARTOGRAPHY: "Pendiente de Cartografía",
      MATCHED: "Corresponde a un predio existente",
      AWAITING_DELIVERY: "Debe llegar en la próxima entrega",
      DISMISSED: "No procede",
    },
    temporaryParcelDecision: {
      MATCHES_EXISTING_PARCEL: "Corresponde a un predio que ya existe",
      AWAITS_NEW_CARTOGRAPHY: "Debe llegar en la próxima entrega cartográfica",
      DISMISSED: "No procede",
    },
    looseLinkKind: {
      ROAD: "Vía",
      PARCEL: "Predio",
      TEMPORARY_PARCEL: "Predio temporal",
    },
    /*
     * Lo que una ficha suelta dice de sí misma, en una línea. Son tres hechos distintos — si la
     * entrevista está terminada, si el servidor la tiene y si alguien sabe a dónde pertenece — y
     * aquí se resumen sin mezclarlos: «Respaldado en servidor» se afirma solo con confirmación del
     * servidor, nunca porque el teléfono crea que envió algo.
     */
    looseCaptureStanding: {
      HELD_ON_DEVICE: "Guardado en este teléfono",
      BACKED_UP: "Respaldado en servidor",
      AWAITING_CARTOGRAPHY: "Pendiente de Cartografía",
      SUBMITTED: "Enviada",
    },
    looseCaptureStandingNote: {
      HELD_ON_DEVICE:
        "Todavía solo en el teléfono. No se ha perdido nada: se sube cuando haya conexión.",
      BACKED_UP: "El servidor confirmó las respuestas de esta ficha.",
      AWAITING_CARTOGRAPHY:
        "Está en el servidor y espera que alguien de Cartografía diga a qué predio o vía pertenece.",
      SUBMITTED: "Entrevista terminada y recibida por el servidor.",
    },
  },
  mobile: {
    /*
     * ¿Tiene el servidor esta ficha? Uno de los tres ejes de ADR-050 §5, y el único que un
     * técnico no puede comprobar por sí mismo: por eso lo dice la pantalla en lugar de dejarlo
     * implícito en «Enviada».
     */
    looseCaptureSync: {
      HELD_ON_DEVICE: "Solo en este teléfono",
      BACKED_UP: "Respaldada en servidor",
    },
    loosePhotosPending:
      "{count} fotografía(s) de esta ficha siguen en el teléfono. Las respuestas ya están a salvo; las fotos se suben cuando haya conexión.",
    /* ---- El calendario, y lo que no hace ---- */
    date: {
      choose: "Elegir fecha",
      hint: "Abre el calendario. Cancelar conserva la respuesta anterior.",
      previousMonth: "Mes anterior",
      nextMonth: "Mes siguiente",
      chooseYear: "Tocar para elegir el año",
      clear: "Quitar la fecha",
      weekday: { mon: "L", tue: "M", wed: "X", thu: "J", fri: "V", sat: "S", sun: "D" },
    },
    /* ---- Lo que falta, en el teléfono ---- */
    review: {
      submitBlocked: "No se envió: hay respuestas por revisar.",
      goToSection: "Ir al apartado",
    },
    /* ---- Elegir de un catálogo oficial ---- */
    pick: {
      choose: "Elegir",
      clear: "Quitar",
      title: "Elegir de la lista oficial",
    },
    appName: "EIA Field",
    /* ---- Socializaciones (bloque 3.1, ADR-041) ---- */
    invitations: "Invitaciones",
    surveys: "Encuestas",
    noInvitations: "No tienes invitaciones por entregar.",
    noInvitationsBody: "Cuando la coordinación genere invitaciones para ti, aparecerán aquí.",
    noSurveyWork: "Todavía no has descargado el trabajo de ninguna vía en este teléfono.",
    noSurveyWorkAction: "Elegir vía y descargar trabajo",
    /*
     * Dos ausencias distintas, y confundirlas fue el defecto que corrige esta entrada.
     *
     * `noSurveyWork` es *este teléfono no ha descargado nada*. Ésta es *la vía está descargada y
     * hoy no tienes fichas de predio en ella*, que es una afirmación sobre lo que el servidor sí
     * contestó, y deja ver que el trabajo suelto y las invitaciones siguen disponibles.
     */
    noSurveyWorkHere:
      "No tienes fichas de predio asignadas en esta vía ahora mismo. Si estás levantando una " +
      "vivienda que no figura, puedes abrir una encuesta sin predio; o cambia de vía.",
    invitationEvent: "Convocatoria",
    invitationWhen: "Fecha y hora",
    invitationWhere: "Lugar",
    invitationRecipient: "Destinatario",
    invitationPurpose: "Propósito",
    recordDelivery: "Registrar entrega",
    deliveryResult: "¿Qué pasó?",
    outcomeDELIVERED: "Entregada",
    outcomeABSENT: "Destinatario ausente",
    outcomeREFUSED: "Rechazada",
    outcomeOTHER: "Otra incidencia",
    deliveryNote: "Nota (opcional)",
    deliveryPhoto: "Fotografía",
    takePhoto: "Tomar fotografía",
    retakePhoto: "Tomar otra",
    photoRequired: "Una entrega necesita una fotografía. Es lo que la hace comprobable después.",
    photoTaken: "Fotografía guardada en el dispositivo.",
    locationDenied: "Sin ubicación. Se guarda vacía; nunca se inventa.",
    saveDelivery: "Guardar en el dispositivo",
    deliverySaved: "Entrega guardada. Se enviará cuando haya señal.",
    deliveryStateSAVED: "Guardada",
    deliveryStateEVIDENCE_PENDING: "Falta subir la fotografía",
    deliveryStateREADY_TO_SYNC: "Pendiente de sincronización",
    deliveryStateSYNCING: "Sincronizando",
    deliveryStateSYNCED: "Sincronizada",
    deliveryStateSYNC_ERROR: "Error al subir; revísala",
    deliveryStateREQUIRES_REVIEW: "Requiere revisión",
    invitationRevoked: "Ya no está a tu nombre",
    invitationRevokedBody:
      "Esta invitación ya no está a tu nombre. Lo que hayas registrado antes se conserva y se envía igual.",
    invitationSettledBody:
      "Esta invitación ya tiene un resultado registrado. No se puede añadir otro intento.",
    /* ---- Selector de vías ---- */
    chooseProject: "Elegir vía",
    chooseProjectLead: "Estas son las vías donde tienes trabajo.",
    workInThisProject: "Trabajar en esta vía",
    changeProject: "Cambiar de vía",
    noProjects: "No tienes trabajo asignado en ninguna vía.",
    noProjectsBody: "Habla con la coordinación si crees que deberías tenerlo.",
    /*
     * «Sincronizar» no vacía esta lista cuando lo que queda es un borrador, y entonces el técnico
     * pulsa sincronizar, no cambia nada y se queda sin poder cambiar de vía. La frase nombra las
     * dos acciones, porque las dos son necesarias y ninguna sustituye a la otra.
     */
    switchBlocked:
      "Primero hay que cerrar lo que tienes guardado: sincroniza lo que esté en cola y termina " +
      "las fichas a medias.",
    switchOffline: "Cambiar de vía necesita conexión: hay que descargar la vía nueva entera.",
    switchDone: "Vía cambiada.",
    pendingOutboxPending: "órdenes por enviar",
    pendingOutboxFailed: "órdenes rechazadas",
    pendingUnsyncedSurveys: "encuestas sin cerrar",
    pendingPendingMedia: "fotografías de visita",
    pendingUnsettledDeliveries: "entregas sin cerrar",
    pendingPendingEvidence: "fotografías de entrega",
    activeProject: "Vía activa",
    commandDelivery: "Entrega de invitación",
    requiresReviewCount: "{count} requieren revisión",
    signInHint:
      "Inicia sesión con conexión una vez. Después podrás trabajar sin señal hasta que venza el trabajo descargado.",
    correctionRevisit: "Revisita de corrección",
    correctionWhy: "Motivo: {reason}",
    correctionNotice:
      "Esta es una captura nueva de un predio ya levantado. La respuesta anterior se conserva y no se modifica; la que envíes aquí pasa a ser la vigente para el análisis.",
    myWork: "Mi trabajo",
    parcel: "Predio",
    chainageAbbrev: "ABS",
    noAssignments: "Sin predios asignados",
    noAssignmentsBody:
      "Descarga tu trabajo cuando tengas señal. Si crees que deberías tener predios asignados, habla con la coordinación del proyecto.",
    searchPlaceholder: "Buscar por predio, sector o abscisa",
    syncNow: "Sincronizar ahora",
    syncing: "Sincronizando…",
    refreshWork: "Actualizar trabajo asignado",
    questionRulesUpdateRequired:
      "Actualiza EIA Field para descargar estas fichas. El trabajo que ya guardaste permanece " +
      "en el teléfono y puede sincronizarse. No desinstales la aplicación.",
    /* El mapa sin conexión: dibujado con la geometría del proyecto, sin proveedor de mosaicos. */
    mapBasemapLoading: "Cargando el fondo cartográfico…",
    mapBasemapPartial:
      "El fondo cartográfico se cargó sólo en parte. Lo que falta queda en blanco; el eje, el predio y los hitos están completos.",
    mapBasemapUnavailable:
      "No se pudo cargar el fondo cartográfico. Se muestra el croquis: eje, predio e hitos sobre fondo liso.",
    mapRetryBasemap: "Reintentar el fondo",
    mapZoomIn: "Acercar",
    mapZoomOut: "Alejar",
    mapCentreParcel: "Centrar predio",
    mapCentreMe: "Centrar mi ubicación",
    mapWithBasemap: "Mapa de referencia del proveedor, con el predio y el eje encima.",
    mapNoBasemap:
      "Croquis del predio sin fondo cartográfico: se dibujan el eje, el predio y los hitos sobre fondo liso. Es lo que funciona sin señal.",
    mapTitle: "Ubicar predio",
    mapLoading: "Abriendo el mapa guardado…",
    mapAbsent:
      "Todavía no ha descargado el mapa de este proyecto. Hágalo con señal: después funciona sin " +
      "ella, aunque cierre la aplicación.",
    mapUnreadable:
      "El mapa guardado es de una versión más nueva de la aplicación y no se puede leer. " +
      "Descárguelo otra vez.",
    mapParcel: "Predio",
    mapParcelAbsent:
      "La cartografía descargada no incluye este predio. Puede que no tenga geometría cargada " +
      "todavía; el trabajo sigue en su lista con su código y su abscisa.",
    mapReferencePoint:
      "Punto de referencia, no una entrada. Está dentro del predio; no indica la vivienda ni el " +
      "acceso.",
    mapChainageCalculated:
      "Los hitos son distancia calculada sobre el eje, no el abscisado oficial del estudio: nadie " +
      "ha declarado dónde está el 0+000.",
    mapPositionSimulated:
      "POSICIÓN SIMULADA. La plataforma informó que la produjo un proveedor simulado; en un " +
      "emulador siempre es así. No es una medición del terreno.",
    mapFetchedAt: "Mapa descargado el {when}",
    mapLocateMe: "Mi ubicación",
    mapDownload: "Descargar el mapa",
    mapDownloadFailed: "No se pudo descargar el mapa. Inténtelo con señal.",
    mapLocationDenied: "No autorizó la ubicación, así que no se puede dibujar su posición.",
    mapLocationTimedOut: "La espera de la posición venció. Puede intentarlo otra vez.",
    mapLocationUnavailable: "La plataforma no pudo entregar una posición.",
    workUpdated: "Trabajo actualizado.",
    noFieldProject:
      "No tienes trabajo de campo asignado. Cuando la coordinación te asigne predios, vuelve a pulsar Actualizar trabajo asignado.",
    multipleFieldProjects:
      "Tienes trabajo asignado en más de un proyecto. Este teléfono solo puede llevar uno a la vez: habla con la coordinación para preparar el dispositivo.",
    photographs: "Fotografías",
    photographsNote:
      "Se guardan en el teléfono al tomarlas o elegirlas y se envían cuando hay señal. El archivo local no se borra hasta que el servidor confirma que la fotografía quedó registrada.",
    photographsGallery: "Elegir de la galería",
    /*
     * El propietario de la cartografía (ADR-062, ADR-064). Tres mensajes y no uno, porque hay tres
     * cosas distintas que decir: quién, que falta el dato, y que esto hay que comprobarlo.
     */
    ownerReference: "Propietario según cartografía · confirmar",
    ownerReferenceMissing: "Sin dato en la cartografía",
    ownerReferenceNote:
      "Es el nombre que trae la cartografía entregada, no una respuesta del estudio. Compruébelo en la puerta y corríjalo si no coincide.",
    ownerReferenceUse: "Usar este nombre",
    photographsGalleryDenied:
      "No se concedió el permiso de galería. Tu trabajo se conservó: puedes tomar una fotografía con la cámara o continuar la visita.",
    photographsGalleryHint:
      "Se identifican como «Imagen elegida», sin la ubicación actual del teléfono.",
    noPhotographs:
      "No hay fotografías pendientes en este teléfono. Las que ya se entregaron están en el estudio.",
    photographsNeedVisit:
      "Hay fotografías que no pueden enviarse porque todavía no se inicia la visita de este " +
      "predio. Están guardadas en el teléfono. Pulsa «Iniciar visita» y se entregarán en la " +
      "siguiente sincronización.",
    sketch: {
      hint: "Adjunta el croquis: tómale una fotografía, elige una imagen del teléfono o adjunta el plano en PDF. No hay editor de dibujo.",
      none: "Todavía no hay croquis adjunto.",
      camera: "Tomar fotografía",
      gallery: "Elegir imagen del teléfono",
      pdf: "Adjuntar PDF",
      saved: "Croquis guardado en el teléfono. Se enviará en la próxima sincronización.",
      pending: "Guardado en el teléfono · pendiente de enviar",
      synced: "Recibido por el servidor",
      retry: "No se pudo enviar · se reintentará",
      unsupported:
        "Ese archivo no es JPG, PNG ni PDF. No se guardó nada: elige otro o tómale una fotografía.",
      galleryDenied:
        "Sin permiso para abrir las imágenes del teléfono. El cuestionario se conservó: puedes tomar la fotografía o adjuntar un PDF.",
      failed: "No se pudo adjuntar el croquis. El cuestionario se conservó: inténtalo otra vez.",
      startVisitFirst: "Empieza la visita para adjuntar el croquis.",
    },
    cameraDenied:
      "No se concedió el permiso de cámara. Puedes continuar la visita sin fotografías.",
    captureFailed: "No se pudo guardar la fotografía. Inténtalo otra vez.",
    startVisit: "Iniciar visita",
    startingVisit: "Iniciando…",
    continueSurvey: "Continuar ficha",
    saveDraft: "Guardar borrador",
    draftSaved: "Borrador guardado en el dispositivo.",
    /*
     * Predios temporales (ADR-051). Un folio no es un código catastral y la pantalla lo dice:
     * «referencia provisional» en todas partes, nunca «predio N.º».
     */
    temporarySection: "Predios temporales",
    temporaryEmpty: "Ningún predio temporal declarado",
    temporaryEmptyBody:
      "Si encuentras un predio que no está en la cartografía entregada, decláralo aquí: recibe una referencia provisional y puedes levantar la encuesta hoy mismo.",
    temporaryDeclare: "Declarar predio temporal",
    temporaryTitle: "Predio no cartografiado",
    temporaryIntro:
      "Esto no crea un predio ni le asigna número. Queda como una referencia provisional que Cartografía revisa con la próxima entrega.",
    temporaryFolio: "Referencia provisional {folio}",
    temporaryContextHeading: "Dónde está",
    temporaryContextBody:
      "Todos los campos son opcionales. Escribe lo que permita volver a encontrarlo: un punto de referencia, la comunidad, la vía que te nombraron o de quién es vecino.",
    temporaryNeighbourReference: "Vecino o colindante",
    temporaryNeighbourHelp:
      "Una referencia del terreno, no de la persona: «junto al predio 41», «al frente de la escuela».",
    temporaryNotes: "Observación",
    temporaryUseLocation: "Tomar mi posición",
    temporaryLocationHelp:
      "Tu posición solo sugiere dónde estás: no decide dónde está el predio ni lo ubica en el mapa.",
    temporaryLocationCaptured: "Posición tomada",
    temporaryLocationDenied: "El teléfono no dio permiso de ubicación. Se declara igual.",
    temporaryLocationUnavailable: "No se obtuvo posición. Se declara igual.",
    temporaryDeclared: "Declarado en este teléfono con la referencia {folio}.",
    temporaryStatePENDING_PUSH: "Guardado en este teléfono",
    temporaryStateDECLARED: "Respaldado en servidor",
    temporaryStateSYNC_ERROR: "El servidor no lo aceptó",
    temporaryPendingCartography: "Lo revisa Cartografía",
    temporaryDecisionNotHere:
      "Este teléfono no muestra lo que Cartografía haya decidido: dice lo que declaraste. La decisión se consulta en el escritorio.",
    temporaryLinkedCaptures: "{count} encuesta(s) asociada(s)",
    temporaryLink: "Asociar a temporal",
    temporaryLinkTitle: "Asociar la encuesta a un predio temporal",
    temporaryLinkBody:
      "Asociar no envía la encuesta ni consume una asignación: solo dice a qué predio pertenece. Puedes seguir editando el borrador.",
    temporaryLinkReason: "Por qué pertenece aquí",
    temporaryLinkReasonHelp: "Mínimo cuatro caracteres. Lo lee Cartografía junto con la encuesta.",
    temporaryLinkNone:
      "Todavía no has declarado ningún predio temporal en este teléfono. Decláralo primero en Mi trabajo.",
    temporaryLinkSaved:
      "Asociación guardada en este teléfono. Se envía en la próxima sincronización.",
    temporaryLinkStatePENDING_PUSH: "Asociación pendiente de envío",
    temporaryLinkStateRECORDED: "Asociación respaldada en servidor",
    temporaryLinkStateSYNC_ERROR: "El servidor no aceptó la asociación",
    draftSaveFailed:
      "No se pudo guardar el borrador en este teléfono. Lo tecleado sigue en pantalla: no cierres la ficha y vuelve a intentarlo.",
    submitOnDevice: "Enviar en el dispositivo",
    submittedOnDevice:
      "Enviada en el dispositivo. Queda pendiente de sincronización hasta que haya señal.",
    readOnlyNotice:
      "Esta ficha ya fue enviada en el dispositivo. No se edita aquí: una corrección es una decisión de la coordinación, no un cambio silencioso en el teléfono.",
    validationFailed: "Faltan respuestas o hay valores no válidos: {details}",
    syncCentre: "Centro de sincronización",
    pendingCommands: "Órdenes pendientes",
    nothingPending: "Nada pendiente. Todo lo capturado está en el servidor.",
    queued: "En cola",
    attempts: "{count} intento(s)",
    needsReview: "Requieren revisión",
    needsReviewBody:
      "Tu trabajo local se conservó completo. La coordinación del proyecto debe resolver estos casos.",
    lastSync: "Última sincronización: {when}",
    neverSynced: "Todavía no se ha sincronizado desde este dispositivo.",
    /*
     * No dice «por sincronizar», y ésa es la corrección.
     *
     * El número es `countPendingWork`: todo lo que este teléfono todavía tiene sin cerrar, con los
     * borradores dentro, porque un borrador es trabajo (TD-187). «Por sincronizar» prometía que
     * pulsar el botón lo movería, y a un borrador a medio escribir no lo mueve ninguna conexión:
     * el 17 de diciembre una brigada leyó «13 elementos por sincronizar», sincronizó, vio el mismo
     * 13 y dedujo que había trabajo atascado. El número era honesto; la palabra no. El desglose
     * de abajo sigue diciendo, línea por línea, cuál de las situaciones es cada cual.
     */
    pendingCount: "{count} sin cerrar",
    /*
     * El rótulo de la pestaña, cuando no hay nada que una petición pueda mover y el teléfono sigue
     * guardando trabajo. Es un estado, sin verbo: *sincronizar* prometía algo que la conexión no
     * cumple, y ésa es la frase que una brigada fotografió el 17 de diciembre (`core/sync-tab.ts`).
     */
    syncTabHeld: "Sin cerrar ({count})",
    pendingOfTotal: "{pending} de {total} por completar",
    allSynced: "Todo sincronizado",
    noPending: "Sin pendientes",
    settings: "Ajustes",
    diagnostics: "Diagnóstico",
    appVersion: "Versión de la aplicación: {version}",
    environment: "Entorno: {environment}",
    localSchema: "Esquema local: v{version}",
    pendingToSync: "Sin cerrar en este teléfono: {count}",
    downloadedWork: "Trabajo descargado",
    formsCard: "Formularios de este teléfono",
    formsCardHint:
      "Los cuestionarios se descargan cuando llega trabajo de una versión que este teléfono todavía no tiene. Si coordinación corrigió el nombre de una ficha, tráelos de nuevo para verlo. No borra borradores, capturas sin enviar ni fotografías.",
    formsRefresh: "Traer los formularios de nuevo",
    formsRefreshing: "Trayendo los formularios…",
    formsRefreshed: "Formularios al día con el servidor.",
    formsRefreshFailed:
      "No se pudieron traer los formularios. No se cambió nada en este teléfono; inténtalo con señal.",
    syncPendingMedia: "{count} fotografía(s) todavía en el teléfono.",
    syncUnsentSurveys: "{count} ficha(s) terminada(s) y sin enviar. Se van en la próxima conexión.",
    /*
     * *Por completar* es lo contrario de *por enviar*: nadie ha terminado de escribirla, así que
     * ninguna sincronización la salda (TD-187). La frase dice dónde terminarla.
     */
    syncDraftSurveys:
      "{count} ficha(s) por completar en este teléfono. Esperar conexión no las termina: " +
      "ábrelas en Mi trabajo y acábalas.",
    syncWithheldForMedia: "{count} ficha(s) esperan a que se entregue la fotografía de su visita.",
    syncHeldForVisit:
      "{count} fotografía(s) no pueden enviarse hasta que se inicie la visita de su predio.",
    syncNeedsAttention:
      "{count} orden(es) que el servidor rechazó. Avisa a la coordinación: no se resuelven esperando.",
    syncStaleGeneration:
      "El servidor dice que este trabajo pertenece a otra base de datos del proyecto. No se envió nada y no se borró nada: queda guardado aparte en este teléfono. Avisa a la coordinación antes de seguir capturando.",
    offlineWindowValid: "vigente",
    offlineWindowExpiring: "por vencer",
    offlineWindowExpired: "vencido",
    diagnosticsPrivacy:
      "Este diagnóstico no incluye respuestas, identificadores de personas ni credenciales.",
    signOutBlocked:
      "Hay {count} elemento(s) sin cerrar. Sincroniza lo que esté en cola y termina las fichas a " +
      "medias antes de cerrar sesión: al cerrarla se borra el trabajo guardado en este dispositivo.",
    signOutHint: "Borra la sesión y los datos guardados en este dispositivo.",
    otherTechnicianTitle: "Este teléfono tiene trabajo de otra persona",
    otherTechnicianBlocked:
      "Quedan {count} elemento(s) sin cerrar del técnico anterior. Esa persona debe entrar con su " +
      "cuenta y cerrarlos —sincronizar la cola, terminar las fichas a medias— antes de que este " +
      "teléfono pueda usarse con otra. Nada se ha borrado.",
    otherTechnicianClearable:
      "Todo lo que había ya está en el servidor, así que puedes empezar limpio. Al continuar se borra la descarga anterior de este dispositivo.",
    otherTechnicianClear: "Empezar limpio",
    otherTechnicianSignOut: "Salir para que entre la otra persona",
    offlineExpired:
      "El trabajo descargado venció. Conéctate para renovarlo; lo que ya capturaste sigue guardado y se sincronizará.",
    offlineExpiring: "El trabajo descargado vence pronto. Conéctate antes de salir a campo.",
    assignmentRevoked:
      "Esta asignación ya no aparece en tu trabajo del servidor. Lo que capturaste aquí se conservó y la coordinación debe revisarlo.",
    surveyUnavailable: "Ficha no disponible",
    /** La asignación nombra un cuestionario que este teléfono todavía no tiene. */
    surveyDefinitionMissing: "Falta el cuestionario de esta ficha",
    surveyDefinitionMissingBody:
      "Esta asignación corresponde a un instrumento que este teléfono todavía no ha descargado. Sincroniza con señal y vuelve a abrirla. No se abre otra ficha en su lugar: las respuestas quedarían guardadas contra un formulario que nadie pidió.",
    surveyUnavailableBody: "Inicia la visita desde el predio para abrir la ficha.",
    parcelUnavailable: "Predio no disponible",
    storageFailedTitle: "No se pudo abrir el almacenamiento local",
    storageFailedBody:
      "EIA Field guarda el trabajo de campo cifrado en el dispositivo, y no lo abre si no puede cifrarlo. Lo que ya capturaste sigue guardado: esto es la apertura, no tus datos.",
    /** Lo que hay que hacer cuando el fallo es pasajero. Nunca «reinstala». */
    storageFailedRetryBody:
      "Suele pasar al volver a abrir la aplicación justo después de cerrarla. Pulsa Reintentar; si sigue sin abrir, cierra la aplicación del todo —no la desinstales— y vuelve a entrar.",
    storageFailedRetry: "Reintentar",
    /** Lo que hay que hacer cuando no lo es. */
    storageFailedNotEncryptedBody:
      "Esta instalación no sabe cifrar la base local, así que la aplicación no guarda nada en ella. Avisa a la coordinación: hace falta la aplicación instalada desde el archivo de instalación, no una vista previa.",
    noContext: "Sin contexto adicional",
    questions: "{count} preguntas",
    photo: "Fotografía",
    addPhoto: "Añadir fotografía",
    photoPending: "Fotografía pendiente de subida",
    photoUploaded: "Fotografía sincronizada",
    mediaPendingWarning:
      "La ficha se envió, pero falta subir {count} fotografía(s). No está completa en el servidor hasta que suban.",
    localSurveyState: {
      NOT_STARTED: "Sin empezar",
      DRAFT: "Borrador en el dispositivo",
      READY_TO_SYNC: "Enviada en el dispositivo · pendiente de sincronización",
      SYNCING: "Sincronizando",
      SYNCED: "Sincronizada",
      SYNC_ERROR: "Error de sincronización",
      CONFLICT: "Requiere revisión",
    },
    conflictReason: {
      assignment_reassigned: "La asignación ya no es tuya. Tu trabajo local se conservó.",
      assignment_cancelled: "La asignación fue cancelada. Tu trabajo local se conservó.",
      survey_version_changed: "El cuestionario cambió en el servidor después de tu descarga.",
      campaign_closed: "La campaña fue cerrada.",
      submitted_server_side: "Esta ficha ya estaba enviada en el servidor.",
    },
    /*
     * Keys carry no dots: lookup is by dotted path, so a segment containing one would be
     * unreachable. The command type is mapped to these names at the call site.
     */
    commandType: {
      visitStart: "Inicio de visita",
      surveyUpsertDraft: "Borrador de ficha",
      surveySubmit: "Envío de ficha",
      visitFinish: "Cierre de visita",
      mediaDeclare: "Fotografía de campo",
    },
  },
} as const;

/**
 * The shape every catalogue must have, with the Spanish strings widened to `string`.
 *
 * `as const` above is what makes the keys exact; without the widening a translator would have to
 * repeat the Spanish text verbatim to satisfy the type, which is the opposite of the point. The
 * structure is required, the words are not.
 */
type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

export type Messages = Widen<typeof messages>;
