import { describe, expect, it } from "vitest";

import { refuseDestination, type Destination } from "../src/gis/destination-guard";

/**
 * Las tres combinaciones que una revisión pidió por su nombre, y las que hacen falta alrededor.
 *
 * El defecto real: se comprobaba el nombre de la base en la conexión de **lectura** y de la que
 * **escribe** sólo el rol. Una configuración mezclada pasaba la guarda.
 */
const BUENA: Destination = {
  db: "eia_studio_staging",
  host: "10.0.1.9",
  port: 5432,
  usr: "eia_app_staging",
  bypass: false,
  cluster: "7691753797021188146",
};
const ESPERADO = { database: "eia_studio_staging" };

describe("refuseDestination", () => {
  it("ambas correctas: no se niega", () => {
    expect(refuseDestination(BUENA, BUENA, ESPERADO)).toBeNull();
  });

  it("lectura correcta y escritura equivocada: se niega", () => {
    const write = { ...BUENA, db: "otra_base" };
    expect(refuseDestination(BUENA, write, ESPERADO)).toMatch(/write connection is on database/);
  });

  it("el caso inverso también", () => {
    const read = { ...BUENA, db: "otra_base" };
    expect(refuseDestination(read, BUENA, ESPERADO)).toMatch(/read connection is on database/);
  });

  it("el mismo nombre en otro servidor: se niega", () => {
    // Lo que una etiqueta de entorno no cubre: dos instancias con una base llamada igual.
    const write = { ...BUENA, host: "10.0.1.24" };
    expect(refuseDestination(BUENA, write, ESPERADO)).toMatch(/different server/);
  });

  it("el mismo nombre y el mismo servidor, pero otro clúster: se niega", () => {
    const write = { ...BUENA, cluster: "1111111111111111111" };
    expect(refuseDestination(BUENA, write, ESPERADO)).toMatch(/different instance/);
  });

  it("un clúster declarado que no coincide: se niega", () => {
    expect(
      refuseDestination(BUENA, BUENA, { ...ESPERADO, systemIdentifier: "9999999999999999999" }),
    ).toMatch(/is not the 9999999999999999999/);
  });

  it("un clúster declarado que nadie puede leer: se niega", () => {
    const ciego = { ...BUENA, cluster: null };
    expect(
      refuseDestination(ciego, ciego, { ...ESPERADO, systemIdentifier: "7691753797021188146" }),
    ).toMatch(/the write connection cannot read it/);
  });

  it("el caso asimétrico: lee el clúster quien NO escribe", () => {
    /*
     * El defecto que esta prueba fija: con la de lectura respondiendo el clúster correcto y la de
     * escritura en blanco, se daba por verificado el destino con la prueba de otra conexión.
     */
    const write = { ...BUENA, cluster: null };
    expect(
      refuseDestination(BUENA, write, { ...ESPERADO, systemIdentifier: "7691753797021188146" }),
    ).toMatch(/the write connection cannot read it/);
  });

  it("y el asimétrico contrario no inventa una coincidencia", () => {
    // Lectura en blanco, escritura correcta: lo que importa está comprobado.
    const read = { ...BUENA, cluster: null };
    expect(
      refuseDestination(read, BUENA, { ...ESPERADO, systemIdentifier: "7691753797021188146" }),
    ).toBeNull();
  });

  it("sin clúster declarado, no poder leerlo no impide escribir", () => {
    const ciego = { ...BUENA, cluster: null };
    expect(refuseDestination(ciego, ciego, ESPERADO)).toBeNull();
  });

  it("una base que parece producción: se niega aunque el descriptor la espere", () => {
    const prod = { ...BUENA, db: "eia_studio_production" };
    expect(refuseDestination(prod, prod, { database: "eia_studio_production" })).toMatch(
      /looks like production/,
    );
  });

  it("un rol de escritura que puede saltarse RLS: se niega", () => {
    const write = { ...BUENA, bypass: true, usr: "eia_migrator" };
    expect(refuseDestination(BUENA, write, ESPERADO)).toMatch(/bypass row level security/);
  });

  it("que la lectura pueda saltarse RLS no es el problema", () => {
    // La conexión de lectura es el migrador a propósito: sólo busca la identidad del actor antes
    // de que exista un contexto. Lo que no puede saltarse RLS es la que escribe.
    const read = { ...BUENA, bypass: true, usr: "eia_migrator" };
    expect(refuseDestination(read, BUENA, ESPERADO)).toBeNull();
  });
});
