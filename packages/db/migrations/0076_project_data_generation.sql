-- De qué generación de filas operativas es este proyecto (TD-166).
--
-- El problema que resuelve: un teléfono no podía distinguir una base **re-creada** de aquella de la
-- que descargó su trabajo. El mismo correo, el mismo *slug* de proyecto y el mismo código de predio
-- vuelven a existir sobre filas distintas, así que una cola acuñada contra la base vieja se reenviaba
-- contra la nueva y la comparación de identidades decía «la misma». `apps/field/src/core/work-scope.ts`
-- ya estaba escrito contra este testigo y lo trataba como *desconocido* mientras no llegara: nunca
-- como *igual*, que es la dirección segura.
--
-- Es un valor **opaco** que sólo se compara por igualdad. No es una marca de tiempo ni un contador:
-- nadie puede deducir de él cuál de dos bases es más nueva, y eso es deliberado —un valor que
-- invitara a ordenarlo se leería como una versión del estudio—.
--
-- El valor por omisión es uno nuevo por fila, así que un proyecto **re-creado** trae otra generación
-- sin que nadie haga nada. Una base **restaurada o reimportada** bajo una fila de proyecto que
-- sobrevive no la cambia: eso es un acto deliberado y tiene su propia operación
-- (`rotateProjectDataGeneration`).
--
-- Relleno: los proyectos existentes reciben un valor nuevo al añadirse la columna. Para un teléfono
-- en campo eso es *aprender un dato*, no *descubrir un cambio* —`compareWorkScope` sólo compara dos
-- generaciones **conocidas**—, así que ningún aparato aparta su trabajo por esta migración.
--
-- Revertir: `alter table app.project drop column data_generation`. Nada depende de ella en la base.
ALTER TABLE "app"."project" ADD COLUMN "data_generation" uuid DEFAULT gen_random_uuid() NOT NULL;

COMMENT ON COLUMN "app"."project"."data_generation" IS
  'Testigo opaco de la generación de filas operativas del proyecto. Sólo se compara por igualdad; no es marca de tiempo ni contador (TD-166).';
