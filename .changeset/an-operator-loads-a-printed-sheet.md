---
"@eia/application": patch
"@eia/db": patch
---

An operator can load a consultancy's printed questionnaire, and a tunnelled script can reach
staging.

`pnpm survey:import-official` reads a specification of a delivered sheet — printed labels, their
order, the alternatives the paper prints, and the notes about what it leaves undefined — and
publishes it as a `SurveyVersion` through the three use-cases a coordinator's browser calls. `plan`
prints the definition with a fingerprint; `apply` writes only with that fingerprint, and a second
`apply` compares the published definition question by question and answers *already published*.

It invents nothing: a unit the sheet does not print, a cardinality it does not declare, a UTM zone
it does not name, a currency or a calculation each stop the import rather than taking a default. It
makes no field required that the source does not, loads none of the completed example's handwritten
answers, leaves drawing and signature areas out of the questionnaire — those are photographed
evidence of a visit, and a typed name is not a signature — and truncates no heading or help text.

`tunnelTlsOptions` moves from an `apps/web` script into `@eia/db` beside the pool it configures, and
`PoolOptions` gains `ssl`, so every operator script can reach a database through an SSH tunnel with
both checks intact: the chain against the internal CA and the certificate's own name (ADR-040).
