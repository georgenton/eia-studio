# ADR-053 — Tres personas con más de un oficio

- **Estado**: Proposed
- **Fecha**: 15 de diciembre de 2026
- **Contexto de entrega**: Producción V1, alta del equipo real de Visión Ambiental en el proyecto
  Bramadora – La Alegría
- **Relacionados**: ADR-030 (preparar un proyecto no es configurarlo), ADR-037 (escribir la ficha
  no es decidir que se pregunte), ADR-043 (la autorización de captura es de una persona),
  ADR-052 (coordinación de campo y cartografía), TENANCY.md §2–§3, SECURITY.md §10b
- **Migraciones**: `0081_combined_project_roles.sql` (tres valores en el enum; ninguna política)

## El problema que lo motiva

La lista de personal de la consultora asigna a tres personas **más de un oficio**, y una
`project_membership` guarda **un** rol. El catálogo no sabía nombrar ninguna de las tres
combinaciones:

| Persona | Oficios que pide la lista | Lo que falta en el rol más cercano |
|---|---|---|
| Coordinación y cartografía | Gestor de información + Coordinador de proyecto + Cartografía | `COORDINATOR` no sostiene `geometry.import` |
| Coordinación y revisión | Coordinador de proyecto + Especialista ambiental + Revisión | `COORDINATOR` no sostiene `quality.review`, `reports.review` ni `social.coding.review` |
| Social y campo | Especialista social + Técnico de campo | `SOCIAL_SPECIALIST` no sostiene `field.capture`, `field.assignments.read_own` ni `media.upload` |

Hasta ahora cada una se había resuelto **recortando**: se eligió el primer oficio de la lista, o
uno que pareciera bastar. Eso es lo que esta decisión deja de hacer. Un perfil recortado no es un
perfil más pequeño: es otro perfil, y la persona descubre lo que le falta el día que lo necesita.

## La decisión

**Tres roles nuevos, cada uno definido como la *unión* de roles que ya existen.**

```
COORDINATOR_GIS         = COORDINATOR ∪ PROJECT_DATA_MANAGER ∪ GIS_SPECIALIST
COORDINATOR_REVIEWER    = COORDINATOR ∪ ENVIRONMENTAL_SPECIALIST ∪ REVIEWER
SOCIAL_FIELD_SPECIALIST = SOCIAL_SPECIALIST ∪ FIELD_TECHNICIAN
```

La unión se **calcula** en `PROJECT_ROLE_PERMISSIONS` a partir de los conjuntos que ya están ahí;
no se vuelve a escribir la lista de llaves. Esa es la razón de que añadir combinaciones sea
seguro: no hay una segunda lista que mantener de acuerdo con la primera, leer el nombre dice
exactamente qué roles contiene, y una prueba afirma las dos mitades — que una combinación tiene
**todo** lo de cada parte y **nada** más.

### Por qué no las otras tres salidas

**No ampliar un rol existente.** Añadir `geometry.import` a `COORDINATOR` lo pondría en manos de
todos los coordinadores de todos los proyectos de todas las organizaciones. ADR-052 ya rechazó
exactamente eso, y el rechazo sigue siendo válido: tres personas no justifican ensanchar un rol
del producto.

**No varias membresías por persona y proyecto.** La tabla tiene una restricción de unicidad por
(membresía de organización, proyecto) y toda la resolución de permisos supone un rol. Romperla es
rehacer el modelo de autorización para resolver tres casos.

**No excepciones por correo.** Una condición que nombre a una persona no es un permiso: es una
regla que nadie encuentra cuando esa persona cambia de puesto.

### Lo que una combinación no hace

No añade ninguna llave que no tenga alguna de sus partes, y la prueba lo afirma recorriendo el
conjunto. En particular `field.capture.authorized` sigue en `PERMISSIONS_HELD_BY_NO_ROLE`: **tener
el oficio técnico no autoriza una captura real**. Esa autorización sigue siendo una fila por
persona y por operación (ADR-043), y recibir `SOCIAL_FIELD_SPECIALIST` no la concede.

Tampoco cambia ninguna política de fila. Ningún predicado de estos esquemas se ramifica por rol de
proyecto: quién ve una fila es `has_project_access` más las banderas que la capa de aplicación
fija desde el conjunto ya resuelto (migración 0079). Un rol nuevo llega con sus banderas correctas
porque salen del mismo mapa.

## El defecto que esto destapó

Cinco predicados en cuatro ficheros comparaban `pm.role = 'FIELD_TECHNICIAN'` literalmente, y
querían decir *alguien a quien se puede mandar a un predio*. Mientras capturaba un solo rol las
dos lecturas coincidían. `SOCIAL_FIELD_SPECIALIST` las separa, y sin corregirlas el resultado
habría sido el peor posible: el rol **tiene** `field.capture`, la interfaz deja intentarlo, y la
consulta que lista destinatarios lo omite — un permiso que existe y no hace nada.

| Fichero | Qué decidía |
|---|---|
| `field/assignments.ts` (×2) | quién aparece como elegible, y si el destinatario elegido existe |
| `field/parcel-work.ts` | si el destinatario elegido existe |
| `field/socializations.ts` (×2) | quién puede entregar una invitación, y si el elegido existe |
| `field/capture-authorization.ts` | el predicado **inverso**: a quién hay que autorizar, porque no captura por rol |

Los seis se sustituyen por `captureRoleList`, que se **deriva** de
`projectRolesWithPermission("field.capture")`. Un rol que gane esa llave es elegible en el mismo
commit; uno que la pierda deja de serlo, sin que nadie tenga que acordarse.

## Consecuencias

- El catálogo pasa de 9 a 12 roles de proyecto. Las tres palabras nuevas en pantalla son
  *Coordinación de proyecto y cartografía*, *Coordinación y revisión* y *Especialista social y
  técnico de campo*, en los dos idiomas (ADR-029).
- `COORDINATOR_GIS` sostiene `pii.read` y `field.responses.read`, que `FIELD_GIS_COORDINATOR`
  excluía a propósito. No es un ensanchamiento silencioso: es lo que *Coordinador de proyecto*
  significa en TENANCY.md §2.2, y el perfil reducido anterior era la suposición, no la petición.
  Quien no coordine el proyecto sigue teniendo `FIELD_GIS_COORDINATOR`, que no cambia.
- `SOCIAL_FIELD_SPECIALIST` es la única combinación que cruza la línea de SECURITY.md §10b, y a
  propósito: la misma persona analiza las respuestas y sale a levantarlas. Las políticas de fila
  no cambian — lo que captura es suyo y lo que lee ya lo leía.
- `FIELD_GIS_COORDINATOR` se queda. Esta decisión no lo sustituye: hay quien hace cartografía y
  coordinación de campo sin coordinar el proyecto.

## Lo que no se decide aquí

Si en el futuro hiciera falta una cuarta, una quinta y una sexta combinación, la respuesta deja de
ser un valor de enum y pasa a ser una tabla de roles por membresía. Tres combinaciones con nombre
son más legibles que una tabla vacía; doce no lo serían. El disparador escrito es **seis**.
