/**
 * Una ficha, una cola de escritura.
 *
 * Cada pulsación guarda la respuesta, y hasta la aceptación del 18 de diciembre de 2026 cada
 * llamada abría sus escrituras **a la vez** que las anteriores. Con varias pulsaciones seguidas —al
 * pegar un texto, o al teclear deprisa la última cifra antes de cerrar la ficha— el UPSERT de una
 * pulsación anterior puede terminar después del de la posterior, y la fila queda con el valor
 * viejo. La pantalla no lo delata: lo que se ve vive en estado de React, que sí está ordenado.
 *
 * Se vio con dos campos del mismo envío: una coordenada escrita `-9512345.25` llegó al servidor
 * como `-9512345`, y un texto de veintiún caracteres llegó con diecinueve. Los dos perdieron
 * exactamente las dos últimas pulsaciones.
 *
 * El arreglo es una cadena de promesas por clave: las escrituras se aplican en el orden en que se
 * pidieron, así que la última pulsación es la que queda. No bloquea la interfaz —guardar ya era
 * asíncrono— y no cambia nada de lo que se escribe, sólo cuándo.
 *
 * Una clave es una ficha, no la base: dos fichas abiertas no se esperan la una a la otra, y dos
 * preguntas de la misma ficha sí, que es justo donde está el error.
 */
const colas = new Map<string, Promise<unknown>>();

export async function enCola<T>(clave: string, trabajo: () => Promise<T>): Promise<T> {
  const anterior = colas.get(clave) ?? Promise.resolve();
  // `catch` aquí y no en `trabajo`: el fallo de una escritura anterior no debe arrastrar a la
  // siguiente, y quien la pidió ya recibió su propio rechazo.
  const propia = anterior.catch(() => undefined).then(trabajo);
  colas.set(clave, propia);
  try {
    return await propia;
  } finally {
    // Sin esto el mapa crece una entrada por ficha abierta y nunca la suelta.
    if (colas.get(clave) === propia) colas.delete(clave);
  }
}
