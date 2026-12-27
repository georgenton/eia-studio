import type { SQLiteDatabase } from "expo-sqlite";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { readCapturedImage } from "../core/captured-image";
import { readPhotographLocation } from "../core/photograph-location";
import { attachMediaLocation, listMediaForAssignment, type LocalMediaRecord } from "../db/repo";
import { useT } from "../i18n";
import { captureMedia } from "../sync/media";
import { Body, Button, Label } from "../ui";

/**
 * El croquis del predio, en el apartado que lo pide.
 *
 * Tres maneras de adjuntarlo y **una sola** que lleva posición. La cámara dispara ahora y en el
 * predio, así que su fotografía puede decir dónde se tomó; una imagen de la galería y un PDF no se
 * hicieron aquí, y fingir lo contrario sería inventar la prueba de una visita. El servidor lo
 * impone con un CHECK y esta pantalla no se lo deja ni intentar: `locationIntent` es `will_not_ask`
 * para las dos, de modo que el teléfono ni siquiera pregunta dónde está.
 *
 * El archivo se copia al directorio de la aplicación **antes** de decir que quedó guardado, igual
 * que una fotografía (ADR-032): la caché del selector la borra el sistema cuando quiere, y un
 * croquis esperando señal una semana en una caché es una fila apuntando a nada.
 *
 * No hay editor de dibujo. Lo que se adjunta es el croquis que ya existe.
 */
export function SketchAttachment({
  db,
  assignmentId,
  visitServerId,
  section,
  editable,
  onChanged,
}: {
  db: SQLiteDatabase;
  assignmentId: string;
  /** Null hasta que empieza la visita: sin visita no hay dónde colgar nada. */
  visitServerId: string | null;
  section: string;
  editable: boolean;
  onChanged: () => void;
}) {
  const t = useT();
  const [sketches, setSketches] = useState<ReadonlyArray<LocalMediaRecord>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const all = await listMediaForAssignment(db, assignmentId);
    setSketches(all.filter((row) => row.kind === "sketch"));
  }, [db, assignmentId]);

  useEffect(() => {
    /*
     * Encadenado en vez de llamado: `reload` es `async`, así que el `setState` ocurre después del
     * efecto y no dentro de él. Llamarlo de forma síncrona dispara renders en cascada, y el lint
     * de React lo detecta — con razón, porque esta lista se vuelve a leer cada vez que se adjunta.
     */
    void Promise.resolve().then(reload);
  }, [reload]);

  async function keep(
    uri: string,
    source: "camera" | "gallery" | "file",
    mimeHint: string | null,
  ): Promise<void> {
    /*
     * Los bytes mandan, no la extensión ni lo que diga el selector. `readCapturedImage` lee la
     * firma y se niega a renombrar: un HEIC de la galería se rechaza con una frase en vez de
     * subirse como JPEG y quedar guardado bajo un tipo que no es.
     */
    let file: Awaited<ReturnType<typeof readCapturedImage>>;
    try {
      file = await readCapturedImage(uri);
    } catch {
      setMessage(t("mobile.sketch.unsupported"));
      return;
    }
    if (mimeHint !== null && mimeHint !== file.mimeType) {
      // No es un error: el selector se equivocó y los bytes decidieron. Se registra en la fila el
      // tipo detectado, nunca el declarado.
      setMessage(null);
    }
    const localId = await captureMedia(db, {
      assignmentId,
      visitServerId,
      sourceUri: uri,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      kind: "sketch",
      note: null,
      // Sólo la cámara pregunta dónde está el teléfono. Las otras dos, nunca.
      locationIntent: source === "camera" ? "will_ask" : "will_not_ask",
      section,
      source,
    });
    if (source === "camera") {
      /*
       * El archivo ya está a salvo. `will_ask` deja la fila en `pending`, y la subida espera ese
       * resultado: hay que resolverlo también para el croquis, igual que para las otras fotos.
       * Negar el permiso, agotar la espera o un error de la plataforma no pierden la imagen ni
       * inventan una coordenada. Galería y PDF no solicitan ubicación.
       */
      try {
        const where = await readPhotographLocation();
        await attachMediaLocation(db, localId, where);
      } catch {
        await attachMediaLocation(db, localId, {
          outcome: "unavailable",
          latitude: null,
          longitude: null,
          accuracyM: null,
          locatedAt: null,
          mocked: null,
          source: null,
        });
      }
    }
    setMessage(t("mobile.sketch.saved"));
    await reload();
    onChanged();
  }

  async function fromCamera(): Promise<void> {
    const ImagePicker = await import("expo-image-picker");
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    // Negar el permiso no pierde el cuestionario: se dice y se sigue.
    if (!permission.granted) {
      setMessage(t("mobile.cameraDenied"));
      return;
    }
    const shot = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      quality: 0.8,
      exif: false,
    });
    if (shot.canceled || !shot.assets[0]) return;
    await keep(shot.assets[0].uri, "camera", shot.assets[0].mimeType ?? null);
  }

  async function fromGallery(): Promise<void> {
    const ImagePicker = await import("expo-image-picker");
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setMessage(t("mobile.sketch.galleryDenied"));
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      exif: false,
    });
    if (picked.canceled || !picked.assets[0]) return;
    await keep(picked.assets[0].uri, "gallery", picked.assets[0].mimeType ?? null);
  }

  async function fromFile(): Promise<void> {
    const DocumentPicker = await import("expo-document-picker");
    const picked = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf"],
      // Copiado por el selector a su caché; `captureMedia` lo mueve de ahí al directorio nuestro.
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    await keep(picked.assets[0].uri, "file", picked.assets[0].mimeType ?? null);
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch {
      // Una frase y nada guardado. El cuestionario sigue donde estaba.
      setMessage(t("mobile.sketch.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      {/*
       * El encabezado del apartado, textual, igual que en el navegador.
       *
       * Decía *Croquis del predio* —una palabra del catálogo— mientras la web imprime
       * *3.4 CROQUIS DEL PREDIO – ÁREA DE TERRENO Y CONSTRUCCIÓN AFECTADOS*. Un técnico que
       * compara la pantalla con la hoja impresa busca el 3.4, y dos clientes que llaman al mismo
       * apartado de dos maneras distintas convierten una comprobación trivial en una duda.
       */}
      <Label>{section}</Label>
      <Body muted>{t("mobile.sketch.hint")}</Body>

      {sketches.length === 0 ? (
        <Body muted>{t("mobile.sketch.none")}</Body>
      ) : (
        sketches.map((row) => (
          <Body key={row.localId}>{`${sourceWord(t, row.source)} · ${stateWord(t, row)}`}</Body>
        ))
      )}

      {editable && visitServerId !== null ? (
        <>
          <Button
            disabled={busy}
            label={t("mobile.sketch.camera")}
            onPress={() => void run(fromCamera)}
            tone="secondary"
          />
          <Button
            disabled={busy}
            label={t("mobile.sketch.gallery")}
            onPress={() => void run(fromGallery)}
            tone="secondary"
          />
          <Button
            disabled={busy}
            label={t("mobile.sketch.pdf")}
            onPress={() => void run(fromFile)}
            tone="secondary"
          />
        </>
      ) : (
        /* Honrado: sin visita abierta no hay a qué colgarlo, y se dice en vez de no ofrecer nada. */
        <Body muted>{t("mobile.sketch.startVisitFirst")}</Body>
      )}

      {message === null ? null : <Body>{message}</Body>}
    </View>
  );
}

type T = ReturnType<typeof useT>;

function sourceWord(t: T, source: string | null): string {
  switch (source) {
    case "camera":
      return t("vocabulary.mediaSource.camera");
    case "gallery":
      return t("vocabulary.mediaSource.gallery");
    default:
      return t("vocabulary.mediaSource.file");
  }
}

/**
 * Lo local y lo subido, por separado.
 *
 * *Guardado en el teléfono* y *recibido por el servidor* son hechos distintos, y confundirlos es la
 * confusión que esta aplicación existe para no cometer (ADR-028). Mientras `serverMediaId` sea
 * nulo, la copia local sigue siendo la única que hay — y por eso no se borra.
 */
function stateWord(t: T, row: LocalMediaRecord): string {
  if (row.serverMediaId !== null) return t("mobile.sketch.synced");
  if (row.state === "FAILED") return t("mobile.sketch.retry");
  return t("mobile.sketch.pending");
}
