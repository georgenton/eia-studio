# Revisión de preguntas solicitada por Alexis

La solicitud de Jorge del 14 de diciembre confirma cuatro anotaciones enviadas por WhatsApp el
11 de diciembre. La evidencia original queda en el informe entregado al cliente, sin añadir al
repositorio la entrega privada completa ni respuestas de personas.

| Solicitud | Ficha y campos | Cambio |
| --- | --- | --- |
| Uso individual o comunitario | Servicios ecosistémicos, `eco_provision_1_4` a `eco_provision_4_4` | Una sola opción: Individual o Colectivo |
| Distinguir el lado por abscisa | Afectaciones `a_parcel_side_initial/final`; Precio comercial `c_parcel_side_initial/final` | Rótulos ABS I y ABS F, campos independientes |
| No deshabilita ¿Cuáles? | Servicios ecosistémicos, `eco_changes_detail`, controlado por `eco_changes` | Deshabilitar al responder No, conservar texto del borrador |
| Ninguna en impactos | Servicios ecosistémicos, `eco_impacts` | Ninguna excluye Positivos/Negativos; los dos últimos pueden coexistir |

Son diez campos modificados. El inventario neutral produce 79, 38 y 57 preguntas. No se crean
preguntas adicionales por esta revisión. El Excel de revisión enumera las 174 y distingue que
todavía no acredita publicación en el proyecto.

## Evidencia de implementación

- `official-survey-controls.ts` declara los identificadores y la procedencia de cada aclaración.
- `official-survey-clarifications.test.ts` comprueba propuesta atómica, repetición sin cambios,
  compatibilidad de paquetes y coincidencia con el importador.
- `question-rules.test.ts` cubre selección exclusiva, detalle inactivo y rechazo de definiciones
  inválidas. Web y Android usan los mismos helpers; las encuestas sueltas Android reutilizan el
  mismo componente de preguntas.
- `official-survey-import.integration.test.ts` incluye publicar v1, copiarla, corregir/publicar v2
  y verificar que v1, sus preguntas y opciones permanezcan intactas.
- `questionnaire-export.integration.test.ts` cubre permisos y aislamiento; el test XLSX verifica
  hojas, contenido y ausencia de fórmulas ejecutables.
- `e2e/survey-authoring.spec.ts` comprueba que una edición sin guardar no se pueda publicar.
- `e2e/question-rules.spec.ts` recorre los controles reales en la web móvil, guarda y relee los
  borradores. Usa un proyecto aislado con tres cuestionarios sintéticos publicados y asignados
  por los casos de uso normales. CI conserva cinco capturas y un resultado con su revisión; esas
  imágenes no son evidencia de Android ni de un despliegue en staging o producción.

Las pruebas locales unitarias, de tipos, estilo y deriva de migraciones se registran en la PR.
Las integraciones con PostgreSQL y el recorrido E2E corresponden a los controles de CI. No se
atribuye a este entorno una prueba en emulador, un teléfono físico ni una sesión autenticada de
producción que no se haya ejecutado.

## Orden para llevarlo al campo

1. Integrar con los controles de CI aprobados y aplicar la migración que amplía los controles de
   forma de los metadatos de preguntas. Mantiene los datos existentes y las claves permitidas.
2. Desplegar por digest la imagen compatible en staging y verificar su revisión en `/health`.
3. Compilar y firmar APKs nuevos por entorno, con códigos superiores a los ya distribuidos;
   verificar origen, firma y actualización conservando la base y cola. No reutilizar un código
   de versión ni presentar los APK 18/6 anteriores como contenedores de estos cambios.
4. Con permisos de autoría, copiar cada ficha publicada a una nueva versión y aplicar los ajustes;
   guardar, revisar y publicar. Conservar versiones, respuestas y campañas anteriores.
5. Inventariar las campañas y el trabajo pendiente antes de elegir el recorrido de prueba:
   - En el proyecto existente, una campaña activa conserva su versión incluso para predios
     asignados después. Publicar una revisión no actualiza esas asignaciones. Para probar la
     revisión como encuesta suelta, pulsar **Actualizar trabajo asignado**, entrar en **Nueva
     encuesta sin predio** y elegir expresamente la ficha y su nueva versión.
   - Para probar una tarjeta de predio con las tres fichas corregidas sin afectar el trabajo
     anterior, preparar un proyecto de ensayo separado, con una sola versión corregida publicada
     por ficha y datos sintéticos. La asignación conjunta puede abrir las tres campañas allí.
   - Si el proyecto operativo ya tiene campañas y borradores, la transición de versiones sigue
     pendiente de diseñar y comprobar. No cerrar campañas con trabajo sin sincronizar ni cambiar
     la versión de sus asignaciones. Si el proyecto aún no tiene campañas, preparar desde el
     principio una única versión corregida por ficha.
   Comprobar las cuatro reglas en web y en Android, también sin conexión, en una encuesta
   asignada y una suelta; sincronizar sin duplicación. Una prueba suelta no acredita la tarjeta
   asignada de tres fichas ni completa sus asignaciones anteriores.
6. Descargar el Excel con el rol de Alexis y cotejar las versiones efectivamente publicadas.
7. Actualizar las capturas posteriores y publicar los manuales desde los PDF regenerados.
8. Concluir la migración/despliegue de producción por el canal de operador autorizado, con su
   respaldo y comprobación, y repetir el recorrido sobre el entorno correcto.

La sesión de desarrollo de esta revisión no dispone de Coolify, la credencial de migración ni
EAS/Android. No cambia credenciales, no limpia entornos y no declara un despliegue inexistente.
Las restricciones de datos personales (TD-137) y de sustitución de cartografía siguen vigentes;
este cambio no las levanta.

### Comprobaciones de operador para el despliegue

El contrato de ejecución vigente está en `deploy/coolify/compose.yml`; la mecánica de la
migración está en `deploy/coolify/README.md` y `STAGING_OPERATIONS.md §12.4`. Sus apartados
históricos no sustituyen la inspección del destino actual. La imagen de esta revisión termina
en `0080_survey_question_rules`: el diario contiene 81 entradas.

Registrar el digest anterior, comprobar un respaldo y ensayar la cadena con la imagen candidata
antes de migrar producción. `DATABASE_MIGRATOR_URL` pertenece al proceso de migración de una sola
ejecución; el compose la excluye de web y worker. Mantener la red y la CA del destino y verificar
TLS. No buscar ni imprimir credenciales. Sólo después de migrar se redespliegan web y worker con
el digest aceptado. `/health` comprueba servicio y revisión, pero el acceso a base de datos y los
permisos se verifican mediante los recorridos autenticados, incluida la descarga de Excel.

TD-166 ya está implementada en la cadena anterior a esta revisión. Esa protección requiere un
cliente que transmita la generación de datos; no acredita por sí sola que todos los APK instalados
la envíen. Las encuestas sueltas y los temporales siguen limitados a `DEMO_SIMULATION`; no cambiar
el régimen de una entrevista real para eludir esa limitación.

La primera ejecución de integración de esta PR detectó que los CHECK de la migración 0063
rechazaban las nuevas propiedades JSON. La comprobación de deriva de Drizzle no detectaba ese
contrato escrito en SQL. Se corrigió mediante una migración posterior, sin modificar 0063 ni
eliminar las guardas, y se añadieron casos de formas válidas e inválidas. La PR debe acreditar
una ejecución de integración aprobada que incluya esa corrección antes de fusionarse.

La segunda ejecución encontró una comparación por orden de claves JSON en la previsualización:
la misma definición leída de PostgreSQL se ofrecía otra vez como corregible. La comparación debe
ignorar el orden de propiedades de objetos, conservando todos los valores y el orden de arrays.
La prueba de publicación conserva la exigencia de reconocer la revisión como ya corregida.

## Manuales y marca

Los cuatro manuales se mantienen en `docs/manuales`, con el símbolo y las fuentes oficiales de
SyntaVera. El generador produce las mismas copias en la carpeta de documentación y en la pública.
La procedencia de marca y las dos correcciones de capturas heredadas están documentadas allí.
Los documentos se entregan como edición para revisión y práctica hasta verificar la publicación.
