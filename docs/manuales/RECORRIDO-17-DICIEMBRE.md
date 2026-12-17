---
title: "Recorrido del 17 de diciembre de 2026"
subtitle: "Tres fichas definitivas · evidencia del cambio desplegado en Pruebas"
author: "SyntaVera"
date: "17 de diciembre de 2026"
lang: es-EC
---

![SyntaVera](marca/syntavera-symbol.png){width=12%}

Este documento es **evidencia de despliegue**, no una guía de uso. Las instrucciones para trabajar
están en el _Manual del técnico de campo_, el _Manual de coordinación y cartografía_ y la _Hoja de
bolsillo_, que son las ediciones vigentes. Los recorridos del 14 y del 15 de diciembre se conservan
sin modificar: describen el estado de aquellas fechas.

# 1. Qué se desplegó

| Qué               | Valor comprobado                                              |
| ----------------- | ------------------------------------------------------------- |
| Revisión servida  | `1938563d218019bd37c9c43d5590b2987c88c7b1`                    |
| Imagen            | `ghcr.io/georgenton/eia-studio@sha256:9fe96b4e...20a9b`       |
| Web y trabajador  | ambos _running · healthy_, con esa misma etiqueta de revisión |
| Migración de base | `0085_instrument_retired_from_operation` aplicada             |
| Entorno           | Pruebas (`eia-staging.syntavera.dev`)                         |

Las dos solicitudes de cambio pasaron las comprobaciones obligatorias antes de integrarse:
_calidad_, _base de datos_, _recorrido de extremo a extremo_ y _compilación del contenedor_.

# 2. Las tres fichas del operativo

| Orden | Ficha                   | Versión | Preguntas | Campaña |
| ----- | ----------------------- | ------- | --------: | ------- |
| 1     | Áreas afectadas         | v2      |        79 | activa  |
| 2     | Encuesta socioeconómica | v1      |       128 | activa  |
| 3     | Servicios ecosistémicos | v2      |        57 | activa  |

Las tres campañas están **activas y en cero**: ningún predio asignado y ninguna ficha enviada al
entregar el entorno.

**Análisis de precio comercial de predios afectados** quedó **retirada del operativo**, con el
motivo registrado y con sus dos campañas cerradas. Sus versiones publicadas y las respuestas que ya
se dieron contra ellas se conservan: retirar una ficha del operativo no borra el registro.

# 3. Dónde se comprobó que ya no se ofrece

Sobre el servidor desplegado, no sobre el repositorio:

| Ruta                                            | Resultado                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| _Preparar proyecto · Formularios_               | las dos versiones aparecen marcadas **Retirada del operativo** y sin _Nueva versión_ |
| Asignación conjunta desde un predio             | tres fichas; el predio 156 dice «Se habilitarán 3 encuestas»                         |
| Apertura y selección de campaña                 | sólo ofrece las fichas del operativo                                                 |
| _Mi trabajo_ en la web                          | sin Precio comercial                                                                 |
| Paquete de trabajo del teléfono                 | tres fichas, una versión de cada una                                                 |
| Selector de encuesta sin predio, web y teléfono | tres fichas, una versión de cada una                                                 |
| Captura nueva pedida directamente al servidor   | **rechazada**, nombrando el retiro del operativo                                     |
| Excel de preguntas del operativo                | cinco hojas, ninguna de Precio comercial                                             |

La penúltima importa más que las demás: un teléfono que conserve el paquete de ayer todavía tiene
el identificador de la versión retirada. «Ya no está en el menú» no es un control, así que el
servidor la rechaza aunque se la pidan directamente.

# 4. El selector de encuestas sin predio ofrecía dos versiones

Comprobando el recorrido en un teléfono real —aplicación de Pruebas, **código de versión 24**— la
misma ficha aparecía dos veces, _v1_ encima de _v2_. Una ficha corregida conserva su predecesora
publicada para siempre, así que esa lista crecía con cada corrección y ninguna etiqueta decía cuál
rige. Desde esta revisión el selector ofrece **una versión por ficha, la vigente**.

# 5. Un teléfono que venía del ensayo anterior

Se probó un teléfono con el paquete y la cola del ensayo, sin reinstalar ni cerrar sesión:

- La sesión siguió siendo válida y el trabajo descargado se abrió sin señal.
- Las asignaciones retiradas quedaron marcadas **Requiere atención**, conservando lo capturado, y
  no permiten iniciar una visita nueva.
- Lo que estaba en cola quedó **guardado aparte**, con el aviso de que se queda en el teléfono y no
  se envía ni se publica. No se anunció como entregado y no volvió a entrar al operativo limpio.
- Tras **Actualizar trabajo asignado**, el teléfono mostró las tres fichas y ninguna cuarta.

Un teléfono sin conexión no puede enterarse de nada de esto hasta que vuelva a hablar con el
servidor. Esa es una limitación conocida del trabajo sin señal, no un fallo de este cambio.

# 6. Lo que este documento no dice

No dice que la captura con personas reales esté habilitada. El proyecto **no tiene una autorización
vigente** y sus capturas son **simulación operativa**: el propio paquete que descarga el teléfono
declara ese régimen. Registrar la autorización es una decisión de Jorge, con su referencia
auténtica; no se inventa aquí y la guarda no se desactiva.

Tampoco dice que la limpieza haya dejado el proyecto en cero absoluto. Cuatro asignaciones
completadas del ensayo, con sus visitas, fichas, respuestas, fotografías y una entrevista suelta,
**siguen en la base a propósito**: este producto no puede borrar evidencia de campo, y tres
protecciones distintas lo impidieron. Ninguna se desactivó. Están todas sobre campañas cerradas, de
modo que no aparecen en el trabajo de nadie.
