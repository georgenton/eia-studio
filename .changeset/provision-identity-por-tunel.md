---
"@eia/web": patch
---

`provision:identity` acepta `--tls-servername` y `--tls-ca`, como ya hacían `bootstrap:owner` y los
dos importadores: una base persistente no está publicada, se alcanza por un túnel SSH, y un túnel
esconde justamente el nombre que `sslmode=verify-full` comprueba. No relaja nada —la comprobación
de identidad de Node se ejecuta igual contra el nombre declarado, y un certificado para cualquier
otro nombre sigue siendo rechazado (`tunnelTlsOptions`, con su control negativo en
`apps/web/test/bootstrap-tunnel-tls.test.ts`). Sin las banderas, el comportamiento es el de antes.
