---
"@eia/application": minor
"@eia/web": patch
---

El formulario de carga de un documento se comprueba antes de que el fichero salga del navegador

Las comprobaciones vivían en el último de los tres pasos, así que una PROCEDENCIA vacía —que es
obligatoria— rechazaba el formulario cuando los bytes ya estaban en el almacén, dejando un objeto
que ninguna versión nombraba. `checkDocumentVersionDraft` ejecuta las mismas reglas y las mismas
negativas que la escritura, sin escribir nada.
