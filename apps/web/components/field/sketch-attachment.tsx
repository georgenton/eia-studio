"use client";

import type { AssignmentSketch } from "@eia/application";
import type { Translator } from "@eia/i18n";
import { useState } from "react";

import { useI18n } from "@/components/i18n/locale-provider";

import { attachSketchAction, requestSketchUploadAction } from "@/lib/sketch-actions";

import styles from "./survey-form.module.css";

/**
 * El croquis del predio, adjuntado desde el navegador.
 *
 * Tres pasos, los mismos que un documento (ADR-031): se pide una intención, el navegador hace el
 * PUT contra el proveedor, y el servidor finaliza comprobando los bytes que lee de vuelta. Los
 * bytes no pasan por el servidor.
 *
 * Lo que este componente **no** hace, y conviene decirlo porque se esperaría: no dibuja. No hay
 * editor de croquis y no lo va a haber; lo que se adjunta es el croquis que ya existe — la
 * fotografía del dibujo a mano, la imagen del levantamiento o el PDF del plano.
 *
 * Y no ofrece *tomar fotografía*: un navegador de escritorio elige un archivo, no dispara una
 * cámara. Por eso `source` sólo puede ser `gallery` o `file` aquí, y la base impone que ninguno de
 * los dos lleve posición — una imagen elegida no es prueba de haber estado en el predio. Tomar la
 * fotografía es lo que hace el teléfono.
 */
/**
 * De dónde salió el archivo, en palabras y no en una clave.
 *
 * El `switch` existe para que el catálogo se compruebe en compilación: `t()` con una plantilla no
 * se puede verificar, y una palabra que falte en un idioma se vería en pantalla como su clave.
 */
function sourceWord(t: Translator, source: string | null): string {
  switch (source) {
    case "camera":
      return t("vocabulary.mediaSource.camera");
    case "gallery":
      return t("vocabulary.mediaSource.gallery");
    default:
      return t("vocabulary.mediaSource.file");
  }
}

export function SketchAttachment({
  tenant,
  project,
  assignmentId,
  visitId,
  surveyInstanceId,
  section,
  sketches,
  basePath,
  editable,
}: {
  tenant: string;
  project: string;
  assignmentId: string;
  visitId: string | null;
  /** Nulo hasta que se guarda el borrador: un adjunto nombra la ficha, y todavía no hay ficha. */
  surveyInstanceId: string | null;
  section: string;
  sketches: ReadonlyArray<AssignmentSketch>;
  basePath: string;
  editable: boolean;
}) {
  const { t, fmt } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<ReadonlyArray<AssignmentSketch>>([]);
  /*
   * Una fila por croquis, aunque llegue por los dos caminos.
   *
   * `sketches` viene del servidor y `added` del estado local tras adjuntar. Cuando la acción
   * revalida la página, la misma fila está en los dos, y concatenarlas la enumeraba **dos veces**
   * —con la misma clave de React, que avisaba de ello en consola—. Un croquis duplicado en la lista
   * no es cosmético: quien revisa la ficha cuenta dos planos donde hay uno.
   *
   * Se desduplica por `id`, y gana la del servidor, que es la que tiene los datos leídos de vuelta
   * del proveedor y no los que este componente supuso al enviarlos.
   */
  const all = [...new Map([...added, ...sketches].map((s) => [s.id, s])).values()];

  async function upload(file: File): Promise<void> {
    if (surveyInstanceId === null || visitId === null) return;
    setBusy(true);
    setError(null);
    try {
      const intent = await requestSketchUploadAction({
        tenant,
        project,
        filename: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (!intent.ok) {
        setError(intent.error);
        return;
      }
      if (intent.viaServer) {
        setError(t("field.sketch.storageUnavailable"));
        return;
      }
      const put = await fetch(intent.url, {
        method: intent.method,
        headers: intent.headers,
        body: file,
      });
      if (!put.ok) {
        setError(t("field.sketch.uploadFailed"));
        return;
      }
      const declared = await attachSketchAction({
        tenant,
        project,
        intentId: intent.intentId,
        objectKey: intent.objectKey,
        assignmentId,
        visitId,
        surveyInstanceId,
        section,
        localId: crypto.randomUUID(),
        /* Un PDF es un archivo; una imagen elegida del equipo, una imagen elegida. Ninguno es
           «fotografía tomada», y la diferencia se guarda tal cual. */
        source: file.type === "application/pdf" ? "file" : "gallery",
        note: null,
      });
      if (!declared.ok) {
        setError(declared.error);
        return;
      }
      setAdded((previous) => [
        ...previous,
        {
          id: declared.mediaId,
          section,
          source: file.type === "application/pdf" ? "file" : "gallery",
          originalFilename: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          capturedAt: new Date(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.sketch} data-testid="sketch-attachment">
      {/*
       * El encabezado del apartado, aquí y no en la definición.
       *
       * Un apartado viaja en las preguntas (ADR-037) y el croquis no es una pregunta, así que este
       * encabezado es copia del producto. Se imprime igual que los de la definición para que quien
       * llena la ficha lea *3.4* donde la hoja dice 3.4, aunque debajo no haya ninguna casilla.
       */}
      <h4 className={styles.sketchTitle}>{section}</h4>
      <p className={styles.sketchHint}>{t("field.sketch.hint")}</p>

      {all.length === 0 ? (
        <p className={styles.sketchEmpty}>{t("field.sketch.none")}</p>
      ) : (
        <ul className={styles.sketchList}>
          {all.map((sketch) => (
            <li key={sketch.id}>
              <a
                data-sketch-source={sketch.source ?? ""}
                href={`${basePath}/media/${sketch.id}?from=field`}
                rel="noreferrer"
                target="_blank"
              >
                {sketch.originalFilename ?? sketch.id}
              </a>
              <span className={styles.sketchMeta}>
                {sourceWord(t, sketch.source)}
                {sketch.sizeBytes === null ? "" : ` · ${fmt.bytes(sketch.sizeBytes)}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {!editable ? null : surveyInstanceId === null || visitId === null ? (
        /* Honrado y no silencioso: todavía no hay ficha a la que colgar el croquis. */
        <p className={styles.sketchEmpty}>{t("field.sketch.saveFirst")}</p>
      ) : (
        <label className={styles.sketchPicker}>
          <span>{busy ? t("field.sketch.uploading") : t("field.sketch.choose")}</span>
          <input
            accept="image/jpeg,image/png,application/pdf"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
            type="file"
          />
        </label>
      )}

      {error === null ? null : (
        <p className={styles.sketchError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
