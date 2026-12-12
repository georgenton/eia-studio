-- Lo que el técnico tecleó en un borrador de ficha asignada, tal cual.
--
-- `app.field_loose_capture` ya guardaba `draft_edit_texts` desde la captura suelta; una ficha
-- contra una asignación no, de modo que un número ilegible («1,23.5», «-», «15,») vivía sólo en la
-- pantalla y volvía en blanco o enderezado al reabrir, mientras la propia hoja promete que se
-- conserva lo tecleado. Defecto D2 de la matriz de 174 preguntas.
--
-- Anulable, sin valor por defecto y sin respaldo: no hay nada que rellenar hacia atrás, porque lo
-- que se perdió no está en ninguna parte. El contenido nunca asciende a respuesta: un valor que no
-- se puede leer sigue siendo texto de edición y la pregunta sigue sin responder.
--
-- Revertir: alter table app.survey_instance drop column draft_edit_texts;
alter table app.survey_instance add column draft_edit_texts jsonb;

comment on column app.survey_instance.draft_edit_texts is
  'Texto literal por pregunta mientras la ficha es borrador. Nunca es una respuesta.';
