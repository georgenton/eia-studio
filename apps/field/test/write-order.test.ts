import { describe, expect, it } from "vitest";

import { saveLooseAnswer } from "../src/db/loose-repo";
import { saveAnswer } from "../src/db/repo";
import { enCola } from "../src/db/write-queue";

/**
 * La última pulsación es la que queda.
 *
 * El defecto que esto cierra se vio en la aceptación del 18 de diciembre de 2026, no leyendo el
 * código: una coordenada tecleada `-9512345.25` llegó al servidor como `-9512345` y un texto de
 * veintiún caracteres llegó con diecinueve. Los dos perdieron **exactamente las dos últimas
 * pulsaciones**, porque cada pulsación abría su escritura a la vez que las anteriores y una
 * anterior podía terminar después.
 *
 * La prueba no usa SQLite: el contrato es el orden, y un controlador que resuelve en orden lo
 * cumpliría por casualidad. Aquí las escrituras resuelven **al revés** a propósito, que es lo
 * peor que puede pasar, y aun así la fila queda con la última.
 */
describe("the order answers are written in", () => {
  it("applies writes in the order they were asked for, even when they resolve backwards", async () => {
    let fila = "";
    const retardos = [60, 50, 40, 30, 20, 10, 0];
    const escribir = (valor: string, ms: number) =>
      new Promise<void>((listo) =>
        setTimeout(() => {
          fila = valor;
          listo();
        }, ms),
      );

    await Promise.all(
      retardos.map((ms, i) => enCola("ficha", () => escribir(`-9512345.25`.slice(0, 7 + i), ms))),
    );

    expect(fila).toBe("-9512345.25");
  });

  it("keeps two sheets from waiting on each other", async () => {
    const orden: string[] = [];
    const lenta = enCola("a", async () => {
      await new Promise((listo) => setTimeout(listo, 40));
      orden.push("a");
    });
    const rapida = enCola("b", async () => {
      orden.push("b");
    });
    await Promise.all([lenta, rapida]);
    expect(orden).toEqual(["b", "a"]);
  });

  /**
   * Las dos escrituras reales, por el camino real.
   *
   * El controlador falso resuelve **al revés**: la primera llamada tarda más que la última. Sin
   * la cola, la fila queda con la primera; con ella, con la última. Es la diferencia entre
   * `-9512345` y `-9512345.25` en el servidor.
   */
  type ControladorFalso = Parameters<typeof saveAnswer>[0];
  const controladorAlReves = () => {
    const filas = new Map<string, string>();
    let llamada = 0;
    const db = {
      runAsync: (sql: string, ...args: readonly unknown[]) => {
        const ms = Math.max(0, 60 - llamada++ * 10);
        return new Promise((listo) =>
          setTimeout(() => {
            if (sql.includes("insert into")) filas.set(String(args[1]), String(args[3]));
            listo({ changes: 1, lastInsertRowId: 0 });
          }, ms),
        );
      },
    };
    return { db: db as unknown as ControladorFalso, filas };
  };

  it("keeps the last keystroke of an assignment's answer", async () => {
    const { db, filas } = controladorAlReves();
    const texto = "-9512345.25";
    await Promise.all(
      [7, 8, 9, 10, 11].map((n) =>
        saveAnswer(db, "s1", "s_coordinates_y", { kind: "blank" }, texto.slice(0, n)),
      ),
    );
    expect(filas.get("s_coordinates_y")).toBe(texto);
  });

  it("keeps the last keystroke of a loose interview's answer", async () => {
    const { db, filas } = controladorAlReves();
    const texto = "Un cuñado y una nieta";
    await Promise.all(
      [17, 18, 19, 20, 21].map((n) =>
        saveLooseAnswer(
          db,
          "c1",
          "s_income_part_otros_detail",
          { kind: "blank" },
          texto.slice(0, n),
        ),
      ),
    );
    expect(filas.get("s_income_part_otros_detail")).toBe(texto);
  });

  it("lets the next write through when an earlier one fails", async () => {
    const falla = enCola("c", () => Promise.reject(new Error("disco lleno")));
    await expect(falla).rejects.toThrow("disco lleno");
    await expect(enCola("c", () => Promise.resolve("escrita"))).resolves.toBe("escrita");
  });
});
