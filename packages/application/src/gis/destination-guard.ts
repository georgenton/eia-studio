/**
 * Qué es, de verdad, el destino de una carga (ADR-062).
 *
 * Vive aparte del script, y es una función pura, por una razón concreta: una revisión encontró que
 * la guarda comprobaba el nombre de la base **sólo en la conexión de lectura** y, de la que
 * escribe, únicamente el rol y `BYPASSRLS`. Una configuración mezclada pasaba y escribía en otro
 * destino si allí existían la identidad y las membresías. El defecto era de una condición que
 * faltaba, no de una consulta: por eso la decisión se prueba sin base de datos, con las tres
 * combinaciones que importan.
 */

export interface Destination {
  /** `current_database()`. */
  readonly db: string;
  /** `host(inet_server_addr())`, o `(socket)`. Lo contesta **el servidor**: un túnel no lo disfraza. */
  readonly host: string;
  readonly port: number | null;
  readonly usr: string;
  readonly bypass: boolean;
  /**
   * `system_identifier` del clúster: no es secreto, y es lo único que distingue dos instancias
   * cuyas bases **se llaman igual**. Nulo cuando el rol no puede leerlo, lo cual no impide escribir:
   * sólo deja de poder exigirse.
   */
  readonly cluster: string | null;
}

export interface DestinationExpectation {
  readonly database: string;
  /** Cuando el descriptor lo declara, deja de ser opcional. */
  readonly systemIdentifier?: string | undefined;
}

/**
 * La negativa, en palabras, o `null` cuando el destino es el que se espera.
 *
 * Devuelve la **primera** razón: una guarda que acumula motivos invita a leerla como una lista de
 * avisos, y esto es una puerta.
 */
export function refuseDestination(
  read: Destination,
  write: Destination,
  expected: DestinationExpectation,
): string | null {
  for (const [label, d] of [
    ["read", read],
    ["write", write],
  ] as const) {
    if (d.db !== expected.database) {
      return `the ${label} connection is on database ${d.db}, and ${expected.database} is expected`;
    }
    // Independiente de APP_ENV, que es una variable que alguien puede equivocar.
    if (/prod/i.test(d.db)) return `database ${d.db} looks like production`;
  }

  // Mismo nombre no es mismo sitio.
  if (read.host !== write.host || read.port !== write.port) {
    return (
      `the read connection is on ${read.host}:${String(read.port)} and the write connection on ` +
      `${write.host}:${String(write.port)} — same name, different server`
    );
  }
  if (read.cluster !== null && write.cluster !== null && read.cluster !== write.cluster) {
    return "the two connections report different cluster identifiers — same name, different instance";
  }
  if (expected.systemIdentifier !== undefined && expected.systemIdentifier !== "") {
    /*
     * La que escribe, y sólo ella.
     *
     * Una versión anterior leía `write.cluster ?? read.cluster`, de modo que con la de lectura
     * respondiendo y la de escritura en blanco se daba por verificado el clúster **de destino**
     * con la prueba de otra conexión. Es el mismo defecto que esta guarda existe para cerrar, una
     * capa más abajo: comprobar una cosa y escribir en otra. Si no puede leerse el clúster donde
     * se escribe, no se ha comprobado, y el descriptor lo exigió.
     */
    if (write.cluster === null) {
      return "the descriptor declares a cluster identifier and the write connection cannot read it";
    }
    if (write.cluster !== expected.systemIdentifier) {
      return `cluster ${write.cluster} is not the ${expected.systemIdentifier} the descriptor expects`;
    }
  }

  // Lo último, porque todo lo anterior describe *dónde* y esto *con qué*: una conexión que puede
  // saltarse RLS invalida cada garantía que la tabla descansa en ella.
  if (write.bypass) return `the runtime role ${write.usr} can bypass row level security`;

  return null;
}
