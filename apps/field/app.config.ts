import type { ExpoConfig } from "expo/config";

/**
 * EIA Field's Expo configuration, which is now three applications rather than one.
 *
 * ## Why this file replaced `app.json`
 *
 * A static manifest can describe exactly one Android package, and the pilot needs three
 * installable builds — demo, staging and production — that can sit on the same handset without
 * one replacing another. Android identifies an application by its `package`, and an install of
 * the same package is an *update*: it inherits the previous app's data directory, which here means
 * its SQLCipher database, its session and any capture that has not been delivered. Two
 * environments sharing a package is therefore not a naming problem; it is a route by which
 * installing production would silently adopt staging's unsynchronised field work and point it at
 * a different server.
 *
 * ## Which environment keeps the original identity, and why it is staging
 *
 * `ec.eiastudio.field` is already installed and signed, and it is the build that has been used:
 * it keeps the identity so that it can go on being *updated* rather than reinstalled, which is
 * what protects whatever it is holding. Demo and production are new applications with their own
 * ids, their own data directories and their own signing keys.
 *
 * The cost is stated rather than hidden: production carries a `.prod` suffix for the life of the
 * installation. The alternative — giving production the clean id and renaming staging — costs a
 * reinstall of the one device that currently holds field work, and a reinstall is the operation
 * that discards it. An installed technician's pending capture outranks the tidiness of an
 * identifier (ADR-042).
 *
 * ## What else has to differ, and what must not
 *
 * - **`scheme`** is per environment, because a deep link is resolved by the operating system
 *   against whatever claims the scheme. Two apps claiming `eiafield://` makes which one receives a
 *   sign-in callback an arbitrary choice of the installer.
 * - **`name`** carries the environment, because a technician with two icons must be able to see
 *   which is which before opening either. The production build is named plainly; the other two say
 *   what they are.
 * - **`versionCode`** is per package and starts again for the new ones. The committed value is the
 *   authority: `EIA_FIELD_VERSION_CODE` overrides it for a **local** build and does *not* reach an
 *   EAS build, because the cloud receives only `eas.json`'s own `env` block — a code passed on the
 *   command line there is silently ignored. Found by building with it and reading the resulting
 *   manifest, which came back carrying the committed number.
 * - **The plugins, the permissions and the SQLCipher flag are identical** in all three. A build
 *   that differed there would not be the same application pointed at another server, which is the
 *   only difference these three are allowed to have.
 */

type FieldEnvironment = "local" | "demo" | "staging" | "sanpablo" | "production";

const FALLBACK_ENVIRONMENT: FieldEnvironment = "staging";

function readEnvironment(): FieldEnvironment {
  const value = process.env.EXPO_PUBLIC_APP_ENV;
  if (
    value === "local" ||
    value === "demo" ||
    value === "staging" ||
    value === "sanpablo" ||
    value === "production"
  ) {
    return value;
  }
  // An unrecognised value is not silently promoted to production: the safest build to produce by
  // accident is the one that talks to the test environment.
  return FALLBACK_ENVIRONMENT;
}

interface EnvironmentIdentity {
  /** Android `package` and iOS `bundleIdentifier`. Changing it makes a *different* application. */
  readonly applicationId: string;
  /** Launcher label. */
  readonly name: string;
  /** Deep-link scheme; one per installable application. */
  readonly scheme: string;
  /** Android version code, per package. */
  readonly versionCode: number;
}

const IDENTITIES: Record<FieldEnvironment, EnvironmentIdentity> = {
  // The development client, which is never distributed.
  local: {
    applicationId: "ec.eiastudio.field.dev",
    name: "EIA Field Dev",
    scheme: "eiafielddev",
    versionCode: 1,
  },
  demo: {
    applicationId: "ec.eiastudio.field.demo",
    name: "EIA Field Demo",
    scheme: "eiafielddemo",
    versionCode: 4,
  },
  // The installed application. Its identity does not change (see above).
  staging: {
    applicationId: "ec.eiastudio.field",
    name: "EIA Field Pruebas",
    scheme: "eiafield",
    // 15: integridad de la entrega, instrumento por asignación, aislamiento entre técnicos y la
    // recuperación de las fichas que el código anterior marcó como enviadas sin estarlo
    // (11 dic 2026).
    //
    // Ni la 13 ni la 14 se distribuyeron. La 14 se construyó antes de que existiera la migración
    // local 10, y dos archivos distintos llamándose igual es precisamente lo que no debe llegar
    // a un teléfono: el código sube porque el contenido cambió.
    //
    // Mismo paquete y mismo certificado que la 12 instalada, así que es una **actualización**:
    // conserva la base cifrada, los borradores, la bandeja de salida y las fotografías.
    //
    // 16: una entrevista sin predio, su folio, sus fotografías y el trabajo sin conexión antes de
    // que exista cartografía (migración local 11, protocolo de sincronización 4 con la sección
    // `looseWork`). Sube también porque el texto numérico de un borrador pasa a guardarse tal como
    // se escribió, y porque un 401 deja de reintentarse en bucle: dos arreglos que cambian lo que
    // el teléfono conserva, no sólo lo que muestra (11 dic 2026).
    //
    // La 16 se construyó y **no se distribuyó**: la página de descarga seguía ofreciendo la 15
    // cuando el trabajo del día ya había cambiado de forma, y entregar una cosa mientras se
    // publica otra es la confusión que este contador existe para evitar. Su número no se
    // reutiliza, porque lo que se entrega ahora no es lo que se compiló entonces.
    //
    // 17: el trabajo del día es una lista de predios con sus tres fichas dentro, cada una con su
    // cuenta declarada; una ficha que el servidor ya tiene deja de ofrecerse como sin iniciar y
    // conserva lo capturado en vez de pisarlo; una fotografía declarada dos veces con otros bytes
    // se contesta `conflict` y el aparato conserva la única copia que hay; y una segunda
    // entrevista suelta con otras respuestas se rechaza en lugar de darse por enviada. Sube
    // además por la migración local 12. Todo eso cambia lo que el teléfono guarda y devuelve, no
    // sólo lo que dibuja (12 dic 2026).
    // 18: la primera que lleva la migración local 14 y el recuento honesto de lo que el teléfono
    // todavía tiene. La 17 que se repartió el 13 de diciembre se quedó en el esquema local 13, así
    // que ésta no es la misma aplicación con otro número: una instalación anterior migra al
    // abrirse. El Centro de sincronización ya no dice «Nada pendiente» al lado de un elemento sin
    // confirmar; ahora nombra lo que queda —en cola, en borrador o esperando a una persona— que es
    // lo que el aparato realmente guarda (14 dic 2026).
    // 19: la primera que lleva la revisión que Alexis pidió el 11 de diciembre — uso individual o
    // colectivo con una sola opción, abscisa inicial y final con rótulos y respuestas propias,
    // «¿Cuáles?» que deja de exigirse sin borrar lo escrito, y «Ninguna» que excluye a las otras
    // dos sin impedir que Positivos y Negativos convivan. Los controles viajan en la definición
    // de cada pregunta, así que el teléfono declara `questionRules` y una instalación anterior no
    // los entiende: por eso este número y no el 18 repartido esa mañana (14 dic 2026).
    // 20: la primera en la que un fallo al abrir el almacenamiento local deja de ser un callejón
    // sin salida. La 19 repartida el 14 de diciembre mostraba «No se pudo abrir el almacenamiento
    // local» tras un cierre forzado y una reapertura inmediata, y el único camino que ofrecía su
    // propio texto era reinstalar —que borra la base cifrada, la clave, los borradores, las
    // fotografías y la cola—. Ahora el intento cierra el conector que abrió, dos aperturas
    // simultáneas son una, hay cuatro reintentos con espera acotada y después un botón; una base
    // que se abre sin cifrar sigue siendo una negativa y no se reintenta (ADR-054, 15 dic 2026).
    // 21: la 20 se repartió el 15 de diciembre y su recuperación tenía dos agujeros en el reparto
    // del conector, no en la apertura: un efecto cancelado cerraba el conector que el efecto
    // vigente acababa de guardar, y un fallo posterior a la apertura reintentaba sin cerrar el
    // anterior. Ahora el conector se guarda en `db/open.ts` y tirarlo es un acto con nombre;
    // una cancelación no cierra nada. El fichero, la clave, los borradores, las fotografías y la
    // cola no se tocan en ninguno de los dos caminos (15 dic 2026).
    // 22: la 21 decía, en un teléfono que no había descargado nada, que «este proyecto no tiene
    // encuestas asignadas» —afirmando algo sobre un proyecto que no existía en el aparato— y no
    // ofrecía allí la acción que sí resuelve el caso. Ahora dice lo que sabe y lleva el botón
    // «Elegir vía y descargar trabajo», que abre el mismo selector que «Actualizar trabajo
    // asignado». El aviso de fotografías tampoco afirma ya que no se tomó ninguna cuando lo que
    // pasa es que las entregadas se liberaron del teléfono. Ninguna de las dos toca la base, la
    // clave, los borradores, las fotografías ni la cola (15 dic 2026).
    // 23: una ficha que requiere atención dice por qué y qué hacer (TD-187); «sin trabajo
    // descargado», «sin predio asignado» y «ningún predio coincide» dejan de ser el mismo
    // texto; el centro separa «por completar» de «por enviar»; y la tarjeta de un predio
    // temporal ya no afirma lo que Cartografía haya decidido, porque este teléfono no lo sabe
    // (16 dic 2026).
    // 24: el teléfono aprende del paquete qué son las capturas de este proyecto, y lo declara al
    // abrir una encuesta suelta o un temporal (TD-189). No es un interruptor global: si nadie lo
    // dijo —servidor anterior, proyecto sin autorización vigente, versión que no pregunta— sigue
    // declarando simulación, que es lo que esta aplicación ha hecho siempre. La 23 no puede
    // capturar en un proyecto autorizado y el servidor se lo dice por su nombre; esta sí.
    // Migración local 15: añade una tabla y no toca sesión, borradores, fotografías ni cola
    // (16 dic 2026).
    // 25: compilada la tarde del 17 de diciembre, después de que la página de descargas de
    // Pruebas resultara ser la única que seguía apuntando la tarjeta de Producción al
    // servidor equivocado. Arreglar esa página exige desplegar Pruebas, y desplegar Pruebas
    // sin este binario le habría roto la subida de fotografías a la 24. Lleva además las
    // palabras del contador de pendientes, que a la aplicación de entrenamiento también le
    // hacen falta. Una escritura que no dice a qué base pertenece se rechaza, y la
    // aplicación lo explica con sus palabras: «esta versión es anterior al operativo
    // actual». También
    // declara la base al pedir la autorización de subida de una fotografía, antes de que
    // viajen los bytes, para no dejar un objeto huérfano en el almacenamiento. La 24 no
    // declara nada en ese momento, así que contra el servidor nuevo sus fotografías se
    // rechazan: conserva el fichero y la fila, y hay que instalar ésta (17 dic 2026).
    // 26: la 25 se quedó sin anunciar. Una auditoría encontró que `App.tsx` seguía componiendo
    // el rótulo de la pestaña inferior con el total que incluye borradores, así que ese botón
    // seguía diciendo «Sincronizar ahora (13)» —el de la fotografía de la brigada— aunque todas
    // las cadenas que usa ya estuvieran corregidas. El defecto no estaba en ninguna palabra sino
    // en unirlas a un número; por eso buscar cadenas dentro del paquete no podía encontrarlo. La
    // 25 ya está en el servidor con ese nombre y no se reemplaza con otros bytes: la compatible
    // es ésta (17 dic 2026).
    versionCode: 26,
  },
  /**
   * La segunda aplicación de staging: misma revisión, mismo servidor, otro aparato.
   *
   * Vive aquí y no como un ajuste dentro de «Pruebas» porque Android identifica una aplicación por
   * su paquete, y una instalación del mismo paquete es una actualización que hereda la base
   * cifrada, la sesión, los borradores, las fotografías y la cola. Dos vías levantándose a la vez
   * en el mismo servidor necesitan dos directorios de datos, no dos pestañas.
   *
   * Empieza en 1: es un paquete nuevo, y su contador no tiene nada que ver con el de Pruebas.
   * Deducir el siguiente del 31 de Pruebas habría sido inventar una historia que esta aplicación no
   * tiene.
   */
  sanpablo: {
    applicationId: "ec.eiastudio.field.sanpablo",
    // El punto medio separa, y dice de qué es esta aplicación sin que haya que abrirla.
    name: "EIA Field · San Pablo",
    scheme: "eiafieldsanpablo",
    versionCode: 1,
  },
  production: {
    applicationId: "ec.eiastudio.field.prod",
    name: "EIA Field",
    scheme: "eiafieldprod",
    // 6: la contraparte de producción de la 18 de pruebas — mismo contenido, su propio paquete,
    // su propio certificado y su propio contador. La 5 se compiló el 12 dic 2026 y no llegó a
    // repartirse a nadie; aun así su número no se reutiliza, porque lo que se entrega ahora no es
    // lo que se compiló entonces.
    // 7: la contraparte de producción de la 19 de pruebas — mismo contenido, su propio paquete,
    // su propio certificado y su propio contador. La 6 se repartió el 14 de diciembre sin la
    // revisión de preguntas (14 dic 2026).
    // 8: la contraparte de producción de la 20 de pruebas — mismo contenido, su propio paquete, su
    // propio certificado y su propio contador. La 7 se repartió el 15 de diciembre sin la
    // recuperación del almacenamiento (15 dic 2026).
    // El 8 estaba reservado en configuración y nunca se compiló: no es un número consumido, así
    // que es el siguiente disponible y es el que se compila ahora, con el mismo contenido que la
    // 21 de pruebas, su propio paquete y su propio certificado (15 dic 2026).
    // 9: la contraparte de producción de la 22 de pruebas — mismo contenido, su propio paquete, su
    // propio certificado y su propio contador. La 8 se compiló y se publicó en la página el 15 de
    // diciembre sin el estado vacío corregido (15 dic 2026).
    // 10: la contraparte de producción de la 23 de pruebas — mismo contenido, su propio
    // paquete, su propio certificado y su propio contador (16 dic 2026).
    // 11: la contraparte de producción de la 24 de pruebas — mismo contenido, su propio paquete,
    // su propio certificado y su propio contador. La 10 se compiló y se publicó el 16 de diciembre
    // sin el régimen efectivo en el paquete, así que no puede capturar en un proyecto con
    // autorización vigente (16 dic 2026).
    // 12: la contraparte de producción de la 25 de pruebas — mismo contenido, su propio
    // paquete, su propio certificado y su propio contador. La 11 se compiló y se publicó el
    // 16 de diciembre y no declara la base al pedir una subida, así que contra el servidor
    // de este corte no puede entregar una fotografía (17 dic 2026).
    // 13: la 12 se compiló por la mañana y todavía rotula «por sincronizar» un número que
    // cuenta borradores, y da el callejón sin salida al cambiar de vía o cerrar sesión. Se
    // compila el mismo día porque entregarle ese defecto a la brigada el día que sale, con la
    // corrección ya integrada, sería entregarle exactamente la confusión que reportó. Mismo
    // certificado, así que se instala encima de la 12 sin perder nada (17 dic 2026).
    // 14: la 13 corrigió las palabras del contador y no el sitio donde se componen. El rótulo de
    // la pestaña inferior seguía siendo «Sincronizar ahora» + el total con borradores dentro, que
    // es exactamente el botón que la brigada fotografió. La 13 ya está publicada y descargada, así
    // que no se reemplaza bajo su propio código: la solución completa de esa incidencia es la 14
    // (17 dic 2026).
    versionCode: 14,
  },
};

const LOCATION_WHEN_IN_USE =
  "EIA Field registra la ubicación del técnico al iniciar una visita y al tomar una fotografía, " +
  "cuando el técnico lo autoriza. Nunca se infiere la ubicación de una vivienda.";

/*
 * La fototeca, abierta sólo para el croquis (ADR-060, que enmienda ADR-032 §2).
 *
 * ADR-032 decidió *«la cámara, nunca la fototeca»* y lo impuso aquí con `photosPermission: false`.
 * El croquis es la quinta clase y la única que necesita la galería: ya existe en muchos predios,
 * dibujado por un topógrafo, y obligar a fotografiarlo produce una fotografía torcida de un papel.
 * Las cuatro clases de fotografía siguen tomándose con la cámara y no hay otra ruta hacia ellas.
 */
const PHOTOS_USAGE =
  "EIA Field pide acceso a tus imágenes únicamente para adjuntar el croquis del predio: un plano " +
  "que ya existe en papel o en PDF. Las fotografías de la visita se toman con la cámara. Lo que " +
  "adjuntes queda marcado como elegido de la galería y no recibe la ubicación del teléfono.";

const CAMERA_USAGE =
  "EIA Field usa la cámara para registrar fotografías de la visita: el predio, la afectación y el " +
  "acceso. Las fotografías se guardan en el dispositivo y se envían al estudio; no se publican al " +
  "cliente ni se envían a ningún proveedor de modelos.";

/**
 * `newArchEnabled` is a real Expo option that the installed `ExpoConfig` type does not declare, so
 * the return type names it rather than casting the whole object and losing every other check.
 */
type FieldExpoConfig = ExpoConfig & { newArchEnabled?: boolean };

export default (): FieldExpoConfig => {
  const environment = readEnvironment();
  const identity = IDENTITIES[environment];
  const versionCode = Number(process.env.EIA_FIELD_VERSION_CODE ?? identity.versionCode);

  return {
    name: identity.name,
    slug: "eia-field",
    scheme: identity.scheme,
    version: "1.1.0",
    orientation: "portrait",
    userInterfaceStyle: "light",
    newArchEnabled: true,
    assetBundlePatterns: ["**/*"],
    ios: {
      bundleIdentifier: identity.applicationId,
      supportsTablet: false,
      infoPlist: {
        NSLocationWhenInUseUsageDescription: LOCATION_WHEN_IN_USE,
        NSCameraUsageDescription: CAMERA_USAGE,
        ITSAppUsesNonExemptEncryption: false,
      },
      buildNumber: String(versionCode),
    },
    android: {
      package: identity.applicationId,
      permissions: ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "CAMERA"],
      versionCode,
    },
    plugins: [
      ["expo-sqlite", { useSQLCipher: true }],
      ["expo-location", { locationWhenInUsePermission: LOCATION_WHEN_IN_USE }],
      [
        "expo-image-picker",
        {
          cameraPermission: CAMERA_USAGE,
          photosPermission: PHOTOS_USAGE,
          microphonePermission: false,
        },
      ],
      "expo-secure-store",
      "./plugins/with-default-locale-permission-copy",
    ],
    experiments: { typedRoutes: false },
    locales: { en: "./locales/en.json" },
    extra: {
      eas: { projectId: "08dc4e60-d223-43aa-a5f3-19b72442cfd0" },
      /**
       * Read by the diagnostics screen so a support photograph of it says which build it is.
       * Non-secret by construction: an environment name and an identifier already visible in the
       * installed package.
       */
      eiaEnvironment: environment,
      eiaApplicationId: identity.applicationId,
    },
    owner: "georgenton0316",
  };
};
