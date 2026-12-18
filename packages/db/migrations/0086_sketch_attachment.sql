------------------------------------------------------------------------------------------------
-- 0086 · el croquis del predio es un adjunto de la ficha, no una fotografía de la visita
--
-- La ficha de áreas afectadas imprime, en su apartado 2.4, una zona grande en blanco rotulada
-- CROQUIS DEL PREDIO - ÁREA DE TERRENO Y CONSTRUCCIÓN AFECTADOS. En papel el técnico la dibuja. En
-- este producto no hay editor de dibujo y no va a haberlo, así que lo que se puede ofrecer con
-- honradez es **adjuntar** lo que ya existe: una fotografía del croquis dibujado a mano, una imagen
-- del levantamiento que el técnico trae en el teléfono, o el PDF del plano que levantó un topógrafo.
--
-- `field_media` ya guarda archivos de una visita, así que esto no crea tabla ninguna. Lo que añade
-- son las cuatro cosas que un adjunto de ficha tiene y una fotografía de visita no.
--
-- ## 1. A qué ficha pertenece
--
-- `survey_instance_id`, `survey_version_id` y `section`. Una fotografía del predio pertenece a la
-- visita; un croquis pertenece a **la ficha que se llenó en esa visita**, a la versión del
-- cuestionario contra la que se llenó y al apartado que lo pide. Sin esas tres cosas un croquis es
-- un archivo suelto colgado de una visita, y nadie sabría luego si el que mira corresponde al
-- cuestionario que lee.
--
-- El vínculo **sobrevive** a una captura suelta que pasa a predio temporal y luego a definitivo: lo
-- que cambia en ese recorrido es el destino de la captura, no la instancia, y el adjunto nombra la
-- instancia.
--
-- ## 2. De dónde salió el archivo
--
-- `source`, con tres valores y ninguno por defecto: `camera`, `gallery`, `file`. No es metadato de
-- adorno. Una imagen elegida de la galería **no es** una fotografía tomada durante la visita, y
-- presentarla como tal sería escribir en el expediente algo que nadie hizo. Por eso
-- `field_media_only_camera_is_located` lo impone en la base y no en el cliente: sólo una captura de
-- cámara puede llevar posición. Una de galería o un fichero la llevan nula, y la pantalla dice de
-- dónde vino.
--
-- ## 3. Un tipo propio
--
-- `sketch` se añade a `field_media_kind`. Los cuatro que había — `parcel`, `affectation`, `access`,
-- `other` — dicen *qué se fotografió*; éste dice *qué apartado se está contestando*. Mantenerlo
-- aparte es lo que permite que una consulta escrita para las fotografías de una visita no devuelva
-- croquis, y al revés.
--
-- ## Lo que no cambia
--
-- Ninguna fila existente: las cuatro columnas son nulas y `sketch` todavía no lo escribe nadie. Las
-- políticas de fila de 0041 siguen siendo las mismas — un croquis se lee con la ficha a la que
-- pertenece, es decir, es mío o tengo `field.responses.read`, y se declara sólo en nombre propio —
-- y la inmutabilidad de 0040 también: `REVOKE UPDATE, DELETE` y su disparador. Un croquis
-- equivocado se sustituye adjuntando otro, no corrigiendo éste.
--
-- Nada de esto llega al portal del cliente, a un proveedor de modelo, al corpus documental ni a un
-- mapa público (ADR-032 §3), y sigue sin llegar por la misma razón de entonces: no hay consulta que
-- lo lleve.
------------------------------------------------------------------------------------------------

ALTER TYPE "app"."field_media_kind" ADD VALUE 'sketch';--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD COLUMN "survey_instance_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD COLUMN "survey_version_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD COLUMN "section" text;--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD CONSTRAINT "field_media_survey_instance_fk" FOREIGN KEY ("tenant_id","survey_instance_id") REFERENCES "app"."survey_instance"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."field_media" ADD CONSTRAINT "field_media_survey_version_fk" FOREIGN KEY ("tenant_id","survey_version_id") REFERENCES "app"."survey_version"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "field_media_survey_instance_idx" ON "app"."field_media" USING btree ("tenant_id","survey_instance_id");
--> statement-breakpoint
-- Un croquis nombra la ficha, su versión y su apartado, o no es un croquis. Y al revés: nombrar un
-- apartado sin nombrar la ficha dejaría un archivo diciendo a qué pregunta contesta sin decir de
-- qué cuestionario.
--
-- `kind::text` y no `kind`: PostgreSQL rechaza usar un valor de enumeración recién añadido en la
-- misma transacción que lo añadió, y comparar como texto dice lo mismo sin partir la migración en
-- dos por una razón que nada tiene que ver con el cambio.
ALTER TABLE app.field_media
  ADD CONSTRAINT field_media_sketch_names_its_sheet CHECK (
    CASE WHEN kind::text = 'sketch'
      THEN survey_instance_id IS NOT NULL AND survey_version_id IS NOT NULL AND section IS NOT NULL
      ELSE true
    END
    AND (section IS NULL OR survey_instance_id IS NOT NULL)
  );
--> statement-breakpoint
ALTER TABLE app.field_media
  ADD CONSTRAINT field_media_source_known CHECK (
    source IS NULL OR source IN ('camera', 'gallery', 'file')
  );
--> statement-breakpoint
-- Sólo una captura de cámara puede llevar posición: una imagen de la galería o un fichero del
-- proveedor de nube no se tomaron aquí, y darles una ubicación sería inventarla.
ALTER TABLE app.field_media
  ADD CONSTRAINT field_media_only_camera_is_located CHECK (
    source IS NULL
    OR source = 'camera'
    OR (location IS NULL AND location_accuracy_m IS NULL AND located_at IS NULL
        AND location_mocked IS NULL AND location_source IS NULL
        AND (location_outcome IS NULL OR location_outcome = 'not_attempted'))
  );
