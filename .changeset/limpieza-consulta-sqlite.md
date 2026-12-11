---
"eia-field": patch
---

Al limpiar un teléfono para un técnico distinto, la aplicación vuelve a consultar SQLite en el
momento de la acción en lugar de fiarse del resumen con el que se dibujó la pantalla. Si entre una
cosa y otra aparece una fotografía copiándose o una orden que agotó sus reintentos, no se borra
nada y la pantalla pasa a decir cuánto habría costado.
