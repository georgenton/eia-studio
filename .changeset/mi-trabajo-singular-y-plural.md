---
"@eia/web": patch
"@eia/i18n": patch
---

*Mi trabajo* concuerda en singular y en plural, en español y en inglés. La cabecera y cada tarjeta
eran una frase con números sustituidos dentro, así que un técnico con un predio leía «1 predios ·
1 fichas · 0 predios por completar». Las tres cuentas son ahora tres frases contadas que se unen
con « · », cada una eligiendo entre dos claves como ya hacía `common.dayOne` — y el cero lleva
plural en los dos idiomas, que es por lo que la elección es `=== 1` y no `> 1`.

`field.myWorkSummary`, `field.myWorkGroupSummary`, `field.myWorkInstrumentCount`,
`field.myWorkParcelSummary` y `field.myWorkCardFichas` se retiran: las dos últimas las sustituyen
las nuevas parejas `myWorkParcelsOne/Other`, `myWorkFichasOne/Other`,
`myWorkPendingParcelsOne/Other` y `myWorkToSendOne/Other`; las tres primeras ya no las usaba nadie
desde que la lista se agrupa por predio (ADR-046).
