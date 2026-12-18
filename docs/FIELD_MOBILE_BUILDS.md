# Building and distributing EIA Field

> What exists in this repository, and what needs an account somebody has to pay for. Related:
> `docs/FIELD_MOBILE_ARCHITECTURE.md` (ADR-028), `docs/FIELD_MOBILE_OFFLINE_UAT.md` (what a build
> is for), `docs/PRODUCTION_V1_GO_LIVE.md` blocker 3.
>
> **Nothing here submits anything to a store**, and no Apple or Google account has been created or
> paid for — both are owner actions with lead times this product does not control. This note also
> said *no build has been produced*; that stopped being true on 21 September 2026 (§10) and is
> corrected here on 27 November 2026, by which date three Android APKs are published and
> downloadable (codes 12 · 4 · 4). What has never happened is a **store submission**.

## 1. What the application declares about itself

| | Value | Why it is fixed |
|---|---|---|
| Display name | `EIA Field` | what a technician sees under the icon |
| Slug | `eia-field` | the Expo project's name |
| iOS bundle identifier | `ec.eiastudio.field` | **immutable once the first build reaches App Store Connect.** Changing it later means a new application and a new install for every technician |
| Android package | `ec.eiastudio.field` | same, for Google Play |
| URL scheme | `eiafield` | the one origin Better Auth trusts beside the web app's (ADR-028). No wildcard, and no scheme this product does not control |
| Marketing version | `1.0.0` | `expo.version`; what a person reads in the store and in the diagnostics screen |
| iOS build number | `expo.ios.buildNumber` | monotonic per marketing version; `autoIncrement` in the production profile |
| Android versionCode | `expo.android.versionCode` | monotonic across every build ever uploaded; `autoIncrement` in the production profile |
| Encryption declaration | `ITSAppUsesNonExemptEncryption: false` | the app uses SQLCipher through the OS's own crypto and adds no proprietary algorithm; declaring it here avoids a per-submission question whose wrong answer delays a release |

### Version numbering

`1.0.0` is the marketing version and moves when the product does. The **build number** moves on
every build, and `autoIncrement` in the production profile makes that the machine's job rather than
somebody's memory: a rejected upload because the build number was reused is the most common and
most avoidable release failure there is.

A staging build and a production build of the same commit may share a marketing version and must
never share a build number.

## 2. Permission strings, in both languages

iOS shows the `Info.plist` string verbatim at the moment it asks, so it is the one piece of copy a
person reads before deciding. Spanish is in `app.json`; English is `apps/field/locales/en.json`,
declared through `expo.locales`, which is how Expo produces `InfoPlist.strings` per language.

Both say the same three things, because they are the ones ADR-032 committed to:

- the **technician's own** location, at the start of a visit, only when allowed — never a
  household's;
- the camera, for the parcel, the affectation and the access;
- photographs stay on the device and go to the study — **never to the client portal and never to a
  model provider**.

Android's runtime prompt shows the system's own text; the rationale the application renders is in
the message catalogue, and is bilingual for the same reason everything else is (ADR-029).

## 3. Build profiles

`apps/field/eas.json`:

| Profile | Distribution | Channel | Points at | For |
|---|---|---|---|---|
| `development` | internal | `development` | `http://localhost:3000` | a developer's own machine, with the dev client |
| `staging` | internal | `staging` | the staging web deployment | **the physical-handset UAT** of `FIELD_MOBILE_OFFLINE_UAT.md` |
| `production` | store | `production` | a production host that does not exist yet | the eight studies |

`EXPO_PUBLIC_API_URL` is **build-time** configuration, never a settings screen: a field application
that can be repointed from inside itself is one tap away from writing demo answers into a real study
(ADR-028, SECURITY.md §10e).

The production profile's URL is deliberately the literal `https://REPLACE-WITH-PRODUCTION-HOST`.
Production hosting is not decided (`PRODUCTION_V1_GO_LIVE.md` blocker 4), and a plausible-looking
placeholder is how a build ships pointing at the wrong place.

## 4. What an owner has to do, exactly

None of this can be done from this repository, and none of it has been done.

1. **An Expo account** and an EAS project, then `eas init` inside `apps/field`, which writes
   `expo.owner` and `extra.eas.projectId`. EAS has a free tier with a build queue; a paid plan buys
   concurrency, not capability.
2. **An Apple Developer Program membership** (US$99/year, a legal entity, and a D-U-N-S number for
   an organisation account). Then App Store Connect can hold `ec.eiastudio.field`, and EAS can
   manage the signing credentials.
3. **A Google Play Developer account** (US$25 once, plus identity verification). Then the package
   `ec.eiastudio.field` is reserved.
4. **Internal distribution**: TestFlight for iOS, or an internal testing track for Android. This is
   what the physical UAT needs; a store release is not required to run it.

Steps 2 and 3 are the ones with real lead time — identity verification can take days.

## 5. What is deliberately not automated

- **No submission.** `eas submit` is not wired into any script and no CI job builds the app. A store
  upload is an irreversible, account-bound action, and CLAUDE.md rule 20's reasoning applies to a
  store exactly as it does to production.
- **No credentials in the repository.** No signing key, no service-account JSON, no App Store
  Connect API key. EAS manages them in the account, and they never reach a lockfile or an
  environment file here.
- **No over-the-air update channel in use.** The `channel` fields exist so a build is labelled; no
  update is published to one. Pushing JavaScript to a field device without a build is a capability
  worth having deliberately, not by default.

## 6. Status

| | Status |
|---|---|
| Configuration (identifiers, versions, permissions, profiles) | **complete in the repository** |
| Expo/EAS account | **blocked — owner action** |
| Apple Developer Program | **blocked — owner action, paid** |
| Google Play Developer | **blocked — owner action, paid** |
| Development build produced | **no** |
| Physical-handset UAT | **PREPARED, not executed** (`FIELD_MOBILE_OFFLINE_UAT.md`) |
| Store submission | **not attempted, and out of scope for this wave** |

## 7. The build capability audit (Go-Live readiness wave)

Checked on the machine this repository is developed on, **18 September 2026**. Nothing is assumed:
each row is the result of running the command in the last column.

| Capability | Status | Blocking? | Owner action | Exact next command |
|---|---|---|---|---|
| **Expo account** | **absent** — `~/.expo/state.json` holds a device uuid and no session | **yes**, for any EAS build | Create an Expo account (free) | `npx eas-cli login` |
| **EAS CLI** | **not installed** | yes | — (installed on demand) | `pnpm add -g eas-cli` |
| **EAS project** | **not linked** — `expo.extra.eas.projectId` and `expo.owner` are both unset in `app.json` | yes | Link once the account exists | `cd apps/field && npx eas-cli init` |
| **Apple Developer account** | **unknown to this machine**; no credential and no Xcode to use one | yes, for iOS only | $99/year, the owner's own identity and payment | — |
| **Google Play account** | **unknown to this machine** | **no** for UAT — an internal APK needs no Play account | $25 once, when publishing | — |
| **Android SDK** | **absent** — `ANDROID_HOME` unset, no `~/Library/Android/sdk`, `adb` not on the path | yes, for a *local* build. **No** for an EAS cloud build | Either install the SDK, or use EAS and skip it | `brew install --cask android-commandlinetools` |
| **JDK** | **absent** — "Unable to locate a Java Runtime" | same as above | Install a JDK 17+ | `brew install --cask temurin@17` |
| **Xcode** | **absent** — only Command Line Tools; `xcodebuild` refuses | yes, for a local iOS build or the Simulator | Install Xcode from the App Store (~15 GB) | `xcode-select --install` then full Xcode |
| **Android handset** | **none detectable** — `adb` is not installed, so none can be enumerated | **yes, for UAT** | Provide a real Android phone | `adb devices` |
| **iPhone** | **none detectable** | no — iOS does not block Android field validation | — | — |
| **JS bundle for both platforms** | **works** — verified 18 Sep 2026 | no | — | `cd apps/field && pnpm bundle` |

### What this adds up to

**No Android build can be produced today**, by either route:

- **via EAS** — no Expo account, so no project to build in;
- **locally** — no Android SDK and no JDK.

Both are fixable, and the EAS route is the cheaper one: an Expo account is free, the build happens
in their cloud, and neither the SDK nor a JDK is needed on this machine. **That is the recommended
path**, and §4 already describes it.

The only step that is genuinely unavoidable and not ours is the **handset**. A build can be produced
without one; the UAT cannot be run without one.

### Android first, and why iOS waiting is acceptable

An **internal APK is enough to validate the field system** — offline capture, sync idempotency,
photographs, the correction revisit. It needs no Play account, no store review and no submission.
iOS needs an Apple account *and* a Mac with full Xcode, and gives no additional confidence about
whether the offline protocol works.

So the order is: Expo account → `eas init` → `eas build -p android --profile staging` → install the
APK → run `FIELD_MOBILE_OFFLINE_UAT.md` on a real phone. iOS follows whenever the account exists.

**Neither path submits anything to a store**, and this wave attempted no submission.

## 8. Activation attempt — Operational Wave B (18 September 2026)

An attempt to produce an internal Android build, and what it found. **No build was produced**, for
one reason and one reason only: nobody is signed in to an Expo account.

### What is ready, verified rather than assumed

| | State |
|---|---|
| `eas.json` staging profile | **correct** — `distribution: "internal"` and `android.buildType: "apk"`, which is what produces an installable APK rather than an AAB |
| Android package / iOS bundle / scheme | **stable** — `ec.eiastudio.field`, `eiafield`. Unchanged and not to be renamed |
| `expo-sqlite` with `useSQLCipher: true` | **present.** Without it the native build would ship a plain SQLite, `PRAGMA key` would silently do nothing, and the application would refuse to open its database on first run (ADR-028) |
| `expo-location`, `expo-image-picker` (`photosPermission: false`), `expo-secure-store` | present, with permission copy in both languages |
| Android permissions | `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA` |
| Field Sync protocol | **v3**, which the server speaks |
| `eiafield://` trusted by Better Auth | **yes, automatically** — `apps/web/lib/trusted-origins.ts` adds the first-party scheme, so `AUTH_TRUSTED_ORIGINS` being unset on Preview is not a problem |
| JS bundle for both platforms | builds (`pnpm bundle`) |

### What is missing

| | State |
|---|---|
| EAS CLI | not installed |
| Expo account | **not signed in** — `~/.expo/state.json` holds a device uuid and no session |
| `extra.eas.projectId` / `expo.owner` | **not set**, which is what `eas init` writes |

### OWNER ACTION — Expo authentication

**A free Expo account is sufficient.** Verified against Expo's own documentation on 18 September
2026: *"EAS Build is available to anyone with an Expo account, regardless of whether you pay for EAS
or use the Free plan."* Internal distribution needs **no Google Play account** — `distribution:
"internal"` produces an APK, and only AAB binaries have to go through the Play Store.

```bash
npm install --global eas-cli     # or: pnpm add -g eas-cli
eas login                        # the one step nobody else can do
cd apps/field && eas init        # creates/links the EAS project, writes extra.eas.projectId
```

**After `eas login` succeeds, everything else can be automated**: linking the project, committing
the (non-secret) project id, producing the build, and recording its id, profile, version and git SHA.
The build itself runs in Expo's cloud, so **neither the Android SDK nor a JDK is needed on this
machine** — which is why this route is recommended over a local build.

```bash
cd apps/field && eas build --platform android --profile staging
```

**Do not run `eas submit`.** Store submission is out of scope.

## 9. How a phone reaches staging (TD-120, resolved in Wave C)

Found in Wave B while validating the staging build profile before spending a build, and it would
otherwise have surfaced as *"the app installs and sign-in does nothing"* on a technician's phone:
the branch alias answers **302** to `https://vercel.com/sso-api?...` for **every** path, including
`/health`. That is Vercel **deployment protection**, and it is deliberate. A phone has no Vercel
session, so a build pointing at that host cannot sign in, cannot pull a Field Pack and cannot sync.

### What the platform actually offers, verified rather than assumed

Wave C read Vercel's current documentation and the project's own configuration instead of
reasoning from memory, and two of the assumptions that would have been natural are **wrong**:

| Assumption | What is actually true |
|---|---|
| "Protection Exceptions are a paid feature" | **Included on Hobby.** The plan table lists *Deployment Protection Exceptions — Hobby: Included*. The team is Hobby |
| "The production URL is exempt, so deploy to production" | **No.** The project's setting is Standard Protection, which exempts *production domains* — custom domains — and Vercel's own migration note says the production **generated** URL "becomes restricted". The account owns no domain, `eia-studio-web.vercel.app` answers `DEPLOYMENT_NOT_FOUND`, and the production branch is `production`, which this programme never touches |

Two further facts about this project, read from the API: every deployment is a **preview**
(`target: preview`, branch `main`), and Protection Exceptions are *"designed for Preview Deployment
domains"*. So the scoped exception the situation calls for is exactly the mechanism the platform
provides, at no cost, for precisely this shape of deployment.

### What Wave C did

| | |
|---|---|
| A **dedicated** hostname | `eia-field-uat.vercel.app`, added to the project and bound to git branch `main`. The reviewer-facing branch alias is left alone |
| The exact origin trusted | `AUTH_TRUSTED_ORIGINS=https://eia-field-uat.vercel.app` on Preview. Not a wildcard, and not `*.vercel.app` — `trusted-origins.ts` says why in as many words: that domain "is not a trust boundary, it is a landlord". `PUBLIC_APP_URL` and `BETTER_AUTH_URL` are deliberately **not** set, because either would move the base URL for every preview |
| Redeployed | so the new origin is in the running deployment before the exception exists |
| The mobile profile | `eas.json` staging now targets the UAT host |
| **Not** done | the exception itself — see below |

### The exception, applied 21 September 2026

> **Project → Settings → Deployment Protection → Deployment Protection Exceptions → Add Domain**
> → `eia-field-uat.vercel.app` → type `unprotect my domain` → Confirm.

Vercel guards it with a typed confirmation, which is why it was done through that form rather than
through an undocumented endpoint: the gate is a control to use, not one to route around. The
listing now shows `eia-field-uat.vercel.app` under **Unprotected Domains**, and nothing else.

It is reversible from the same screen — Remove, confirmed with `reprotect my domain`.

**The docs contradict themselves on availability and the dashboard settles it**: Vercel's pricing
table says *Deployment Protection Exceptions — Hobby: Included*, another of its pages describes the
feature as Pro-or-Enterprise. On this Hobby team the section is present and functional.

### What the exception does and does not do

It removes **Vercel's outer barrier on one hostname**. It removes nothing of EIA Studio's own:
Better Auth, tenant and project membership, capability resolution, row level security and field
assignment isolation are all inside the application and are untouched by it. Proven locally against
the production build, unauthenticated:

| Request | Answer |
|---|---|
| `GET /health` | **200** `{"status":"ok",…}` |
| `GET /sign-in` | **200** |
| `GET /t/{tenant}` | **307 → /sign-in** |
| `GET /t/{tenant}/p/{project}` | **307 → /sign-in** |
| `GET /portal/{tenant}/{project}` | **307 → /sign-in** |
| `POST /api/field/pack` | **401** `{"error":"unauthenticated"}` |

**Vercel-reachable is not EIA-Studio-public**, and the table is what that sentence means.

Re-measured against the live host once the exception was applied, and it holds there too — with
`/health` returning the running `gitSha`, so the answer is this deployment's and not a cache's.

Being honest about what is still true: the exception makes the staging *instance* reachable from
the internet. Keeping the reviewer alias protected reduces incidental discovery; it does not
restrict access, because both hostnames serve the same deployment and the same database. Staging
holds synthetic, PII-free demo data only (`STAGING_OPERATIONS.md` §4), and that is the reason this
is acceptable here and would not be acceptable for a project holding real data.

### What was refused

**Protection Bypass for Automation**, and **Shareable Links**. Both are a long-lived secret that the
application would have to carry, and a React Native binary is distributable: anything inside it is
recoverable by whoever holds the phone. ADR-028 forbids it in as many words — no service token, no
signing key, no shared credential — and `apps/field/test/bundle-safety.test.ts` enforces it.

**Disabling protection for the project**, which would have unprotected every preview of every
branch, including the ones that carry unreviewed work.

## 10. The project is linked, and the first APK exists (21 September 2026)

`eas init` created **`@georgenton0316/eia-field`** (`08dc4e60-d223-43aa-a5f3-19b72442cfd0`) and wrote
two non-secret values into `app.json`: `extra.eas.projectId` and `owner`. Android credentials are
**EAS-managed** — the keystore was generated in Expo's cloud and never touches this repository.

### What the linking step tried to change, and did not get to keep

`eas init` also rewrote `android.permissions` into fully-qualified names and **added
`android.permission.RECORD_AUDIO`**. That was reverted, and the finding underneath it is the part
worth keeping:

**The microphone permission was already there.** Resolving the configuration at `main` — before any
of this wave's changes — with `expo config --type introspect` returns `RECORD_AUDIO` in the Android
permission list. `expo-image-picker`'s config plugin adds it unless told otherwise, so **the first
native build would have asked a technician for microphone access**, and nobody would have found out
until the APK was on a phone. `eas init` did not introduce it; it made it visible.

The fix is the idiom ADR-032 already uses for the photo library: `microphonePermission: false`, which
both withholds the permission and puts it on the plugin's *blocked* list. Verified by resolving the
configuration again:

```
android.permission.ACCESS_COARSE_LOCATION
android.permission.ACCESS_FINE_LOCATION
android.permission.CAMERA
android.permission.READ_EXTERNAL_STORAGE      ← TD-121
android.permission.WRITE_EXTERNAL_STORAGE     ← TD-121
android.permission.INTERNET
```

The two storage permissions come from the same library and are **not** used by this application —
field media is copied into the app's own documents directory at capture. They are recorded as
TD-121 rather than removed in the hour before the first installable build, because an untested
`blockedPermissions` that broke the camera path would have no handset in the loop to reveal it.

### Recorded for the build

| | |
|---|---|
| Expo account | `georgenton0316` |
| EAS project | `@georgenton0316/eia-field` · `08dc4e60-d223-43aa-a5f3-19b72442cfd0` |
| Profile | `staging` — `distribution: internal`, `android.buildType: apk` |
| API target | `https://eia-field-uat.vercel.app` |
| App version | `1.0.0`, versionCode `1` |
| Field Sync protocol | **3** |
| Credentials | EAS-managed remote keystore; nothing committed |

**`expo-updates` is not installed**, so the profile's `channel: "staging"` carries no over-the-air
update mechanism. That is the current state rather than an oversight: this application has never had
OTA updates, and a build that could silently replace its own JavaScript in a technician's hands is a
decision to take deliberately, not to acquire by installing a package to quiet a warning.

## 11. The first build failed, and the gate that should have caught it

`56b2eaf7` ran Gradle and CMake to completion and then failed at
`:app:createBundleReleaseJsAndAssets`. The Gradle error EAS reports —
`EAS_BUILD_UNKNOWN_GRADLE_ERROR` — is not the cause; ninety lines earlier the log says:

```
Failed to construct transformer:  Error: Cannot find module 'babel-preset-expo'
```

`apps/field/babel.config.js` names `babel-preset-expo`, and **no `package.json` declared it**. pnpm
links only what is declared, so Babel could not resolve it, Metro's transformer was never
constructed, and the bundle was empty.

### The part worth keeping: the gate was passing vacuously

`expo export` **exits 0 when it bundles nothing.** `pnpm bundle` had been printing

```
› Files (1):
metadata.json (150B)
Exported: .expo-export
```

— no `android bundles`, no `.hbc`, 150 bytes — and being read as a passing check, here and in the
wave reports before it. A bundle of zero modules is not a smaller bundle; it is no application at
all, and the exit code said nothing. With the preset declared, the same command reports **852
modules** and a **2.9 MB** Hermes bundle per platform.

So `pnpm bundle` now ends in `scripts/assert-bundle.mjs`, which asserts the **artefact**: every
requested platform must have a `.hbc` or `.js` bundle above a floor far below a real one and far
above an empty one. The failure now surfaces in seconds, locally, instead of four minutes into a
native build — or on a technician's phone.

## 12. The second failure: iOS permission copy in Android's resources

With the preset declared, build `b665c60b` got the bundle through and failed further along, at
`:app:lintVitalRelease`:

```
values-b+en/strings.xml:2: Error: "NSLocationWhenInUseUsageDescription" is translated here
but not found in default locale [ExtraTranslation]
```

`expo.locales` exists so an English-language device shows the English permission prompts ADR-029
requires. `@expo/config-plugins` reads `config.locales` with **no platform scoping**
(`android/Locales.js`: `return config.locales ?? null`), so the English file is also written as
Android string resources. The default `res/values/strings.xml` held only `app_name`, so Lint was
right: a translation exists for a string the default locale does not have.

**The lint is not disabled.** `ExtraTranslation` is a real check, and a genuine Android translation
missing from the default locale should still fail a release. What was missing was the default
itself. This app's default language is Spanish (ADR-025), so `plugins/with-default-locale-permission-copy.js`
puts the Spanish copy in the default resources and leaves `values-b+en` with the English — a
coherent bilingual resource set rather than a suppressed warning.

Two details that cost a round trip each, recorded so the next person does not pay them again:

- **A `withDangerousMod(['android', …])` runs at the *start* of the Android mod chain**, so a first
  attempt that deleted the generated file was undone by the locales mod writing it afterwards.
  `withStringsXml` targets a different file and is order-independent.
- **`translatable="false"` is the other half of the same lint error.** Marking the default strings
  untranslatable makes Lint object to the English file translating them. They carry no such flag.

## 13. The first APK — verified, not assumed (21 September 2026)

| | |
|---|---|
| EAS build | **`f882d36e-c5ea-4385-9555-cfe6ffb93659`** · status **FINISHED** |
| Expo account / project | `georgenton0316` · `@georgenton0316/eia-field` (`08dc4e60-d223-43aa-a5f3-19b72442cfd0`) |
| Git commit | `69f57ea` |
| Profile / distribution | `staging` · internal · **APK** |
| Version | `1.0.0`, versionCode `1` |
| Field Sync protocol | **3** |
| Artefact | 92 MB `.apk` — the install link is on the build page; it is not recorded here, because an EAS artefact URL is a download credential for a build |

**What was checked inside the file**, rather than inferred from the build succeeding:

| Claim | Evidence |
|---|---|
| It is a real Android application | `classes.dex` ×3, `lib/{arm64-v8a,armeabi-v7a,x86,x86_64}/*.so` |
| The JavaScript is embedded and not empty | `assets/index.android.bundle`, **2 381 448 bytes** |
| It talks to the UAT host | `https://eia-field-uat.vercel.app` in the bundle; the old branch alias appears nowhere |
| Identifiers are unchanged | `ec.eiastudio.field`, scheme `eiafield` in the manifest |
| **SQLCipher is genuinely compiled in** | `sqlcipher_extra_init`, `sqlcipherPagerSetCodec`, `sqlcipherPagerGetCodec` in `libexpo-sqlite.so`. `useSQLCipher: true` is a configuration flag; this is the native library it produced (ADR-028) |
| **No microphone** | `android.permission.RECORD_AUDIO` is absent from the manifest, probed by exact byte sequence |
| Permissions shipped | `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`, `INTERNET`, and `READ_/WRITE_EXTERNAL_STORAGE` (TD-121). No `READ_MEDIA_IMAGES` |

What this does **not** establish: that the camera, GPS, offline capture or sync work. Nothing here
has run on a handset. The physical UAT is `FIELD_MOBILE_OFFLINE_UAT.md`, and it waits on the
Deployment Protection exception of §9 and on a phone.

## 10. La compilación dejó de ser remota (16 diciembre 2026)

La cuenta `georgenton0316` **agotó su cuota de compilaciones Android del plan Free** y no se
restablece hasta el **1 de enero de 2027**. La 23 de Pruebas no se compiló en EAS Build.

Se compiló **en esta máquina**, con el mismo CLI y el mismo perfil:

```
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
ANDROID_HOME=$HOME/Library/Android/sdk \
npx eas-cli build --platform android --profile staging --local --non-interactive --output <ruta>
```

Tres cosas que importan y que se comprobaron, no se supusieron:

| Qué | Cómo se comprobó |
|---|---|
| **La firma es la misma** | `apksigner verify --print-certs` sobre la 22 publicada y sobre la 23: `8d307589ccd07f4a93cef7353272ec2224ff2ab482a95df68abaad4fe398f4c5` en las dos. `--local` descarga las credenciales del servidor de Expo para la compilación; no hay un segundo certificado |
| **La identidad es la misma** | `ec.eiastudio.field`, `versionName 1.1.0`, `versionCode` 22 → 23 |
| **Instala encima sin perder trabajo** | `adb install -r` en los dos emuladores con trabajo pendiente; los borradores, las fotografías y la cola siguieron ahí |

Y una que **no** se resolvió: **la 23 no está publicada**. La página `/android.html` enlaza
artefactos `https://expo.dev/artifacts/eas/…`, que sólo existen para una compilación en la nube.
Un APK local no tiene esa dirección. Publicarlo pide una de dos decisiones del propietario —
pagar el plan de Expo, o alojar el fichero en otro sitio— y ninguna de las dos la toma este
repositorio.

**JDK 25 no sirve.** El JBR que trae Android Studio es 25 y falla al configurar CMake para
`expo-modules-core` («A restricted method in java.lang.System has been called»). El 17 de Homebrew
compila sin tocar nada más.

### 10.1 Dónde vive el APK ahora (16 diciembre 2026)

La página de entrega enlazaba `https://expo.dev/artifacts/eas/…`, direcciones que sólo existen
cuando la compilación se hizo en la nube. Con la cuota agotada hasta el 1 de enero, las
compilaciones de hoy no tienen ninguna, y dejar la página apuntando a la 22 mientras se anuncia la
23 sería decir una cosa y entregar otra.

El fichero lo sirve ahora la propia aplicación web. Es posible sin escribir código porque el
servidor de Next en modo `standalone` lee `public/` **del disco** en tiempo de ejecución, no del
paquete: un volumen montado en `/app/apps/web/public/descargas` se sirve en `/descargas/…` sin más.

| | |
|---|---|
| Volumen | `szmfpjqopn9h4pbhb4lkxato-descargas-apk`, montado en el contenedor `web` de Pruebas |
| Direcciones | `/descargas/eia-field-pruebas-25.apk` (Pruebas) y `/descargas/eia-field-produccion-13.apk` (Producción, servida desde su propio servidor desde el 17 de diciembre) |
| Fuera del repositorio | 99 MB cada uno; un binario de ese tamaño en Git es permanente y se arrastra en cada clonación y en cada imagen |
| Lo que la página promete | el código de versión, el SHA-256 del fichero y la huella del certificado, los tres comprobados contra el APK que está en el volumen |
| El QR | regenerado. El emisor que lo escribe se verificó primero reproduciendo **byte a byte** el QR que ya estaba en la página, y cada código nuevo se vuelve a leer de su propio trazado para comprobar que da la matriz de su dirección |

Lo que esto **no** resuelve: el APK de Producción se descarga desde el servidor de Pruebas, porque
ahí vive la página de entrega. No es un problema de aislamiento —el fichero es el mismo, firmado
con la identidad de Producción y comprobado por su huella— pero conviene decirlo en voz alta.

### 10.2 El registro de almacenamiento no montó nada (16 diciembre 2026)

Lo que se creyó hecho el 16 de diciembre por la mañana no lo estaba, y la comprobación que lo
descubrió es la que la propia orden pedía: **mirar el montaje real del contenedor**, no el registro.

| Qué se comprobó | Qué dijo |
|---|---|
| El registro en Coolify | existe: volumen persistente `descargas-apk` en `/app/apps/web/public/descargas` |
| El volumen de Docker | existe: `szmfpjqopn9h4pbhb4lkxato-descargas-apk`, con los dos ficheros dentro |
| `docker inspect web-vih786…` | **un solo montaje**: el enlace de la CA interna. Ninguno de descargas |
| El compose generado en `/data/coolify/services/…/docker-compose.yml` | dos bloques `volumes:`, los dos con la CA y nada más |
| `GET /descargas/eia-field-pruebas-23.apk` | **404** |

Es exactamente la trampa que el comentario de la CA en `deploy/coolify/compose.yml` ya describía, y
que nadie volvió a leer: **para un servicio basado en compose, Coolify renderiza este fichero; un
registro de almacenamiento escribe en el host y no monta nada.** Los APK habían estado accesibles un
rato porque se copiaron dentro del sistema de ficheros del contenedor en marcha, que es lo que el
despliegue siguiente descartó sin decir nada.

La corrección es un enlace en el compose, junto al de la CA y por la misma razón:

```yaml
- ./descargas:/app/apps/web/public/descargas:ro
```

De sólo lectura, porque nada en este producto escribe ahí, y sólo en `web`: el trabajador no sirve
ficheros. Los binarios siguen fuera de Git —100 MB por entrega sería un repositorio que nadie puede
clonar— y viven en `/data/coolify/services/vih786wuduzmldekoq3zdies/descargas/`, con su SHA-256
publicado en la propia página para que lo servido se pueda contrastar con lo compilado.

### 10.3 Los binarios de TD-189 son el 24 y el 11 (16 diciembre 2026)

El 23 y el 10 **preceden** a la corrección de TD-189: se compilaron antes de que el teléfono
aprendiera del paquete qué son las capturas del proyecto, así que anunciarlos como entrega de esa
corrección habría sido decir algo que el binario no hace.

| | Pruebas | Producción |
|---|---|---|
| Fichero | `eia-field-pruebas-24.apk` | `eia-field-produccion-11.apk` |
| `versionCode` | 23 → **24** | 10 → **11** |
| `versionName` | 1.1.0 | 1.1.0 |
| Identidad | `ec.eiastudio.field` | `ec.eiastudio.field.prod` |
| Rótulo | EIA Field Pruebas | EIA Field |
| Destino declarado en el manifiesto | `staging` | **`production`** |
| SHA-256 | `07ca717b8935d96261c63b47e6381bebf92b4d7b172da7c3d1af6499ab2cea0b` | `37e1a693b00f58a7e861f32dc1973c6c85879ef9c69e1ee05ad38af87a17af34` |
| Certificado de firma | `8d307589…f4c5`, **el mismo que el 22 y el 23** | `635d20f2…ccd5`, **el mismo que el 10** |

La firma es lo que permite instalar encima sin desinstalar, de modo que **la sesión, los borradores,
las fotografías y la cola siguen donde estaban**. Un certificado distinto habría obligado a borrar
los datos de la aplicación, que es exactamente lo que no se puede pedir a quien tiene trabajo sin
sincronizar.

**El APK de producción se descarga del dominio de pruebas**, y conviene decir por qué en vez de
dejarlo notar: la página de entrega es un fichero estático servido por el contenedor web de
*staging*, y producción todavía no tiene organización ni usuarios, así que no hay a quién
entregársela desde allí. El binario **sí apunta a producción** —su manifiesto declara `production` y
su identidad es `ec.eiastudio.field.prod`, comprobado con `pnpm field:verify-apk`—, de modo que
quien lo instale desde esa página habla con el servidor de producción y no con el de pruebas. Es una
dependencia de **dónde se aloja el fichero**, no de a dónde se conecta.

Cada código QR se comprobó **descodificándolo**, no mirándolo: se reconstruye la matriz desde el
`path` del SVG de la página y se lee con un descodificador independiente. Los tres leen exactamente
la dirección de su propio enlace, incluida la tarjeta de demostración, que no se tocó.

### 10.4 El binario del corte es el 12 (17 diciembre 2026)

El 11 **precede** a la obligación de declarar la base al pedir una subida. Lo comprobé en el propio
binario descargado desde producción: su paquete lleva `dataGeneration` y `stale_data_generation`
—así que **sincroniza bien** contra el servidor de este corte, porque el testigo sí viaja en el
empuje— y **no** lleva `data_generation_not_declared`, porque esa palabra es de hoy. Lo que le falta
es declarar la base en el **intento de subida**, que es un campo nuevo: contra el servidor nuevo sus
fotografías se rechazan con la razón que no sabe nombrar. **No pierde nada** —conserva el fichero y
la fila— pero no puede entregar una fotografía.

De ahí sale el orden de despliegue, que no es el obvio: **primero la APK, después el servidor.**

| | Producción |
|---|---|
| Fichero | `eia-field-produccion-12.apk` |
| `versionCode` | 11 → **12** |
| `versionName` | 1.1.0 |
| Identidad | `ec.eiastudio.field.prod` |
| Rótulo | EIA Field |
| Destino declarado en el manifiesto | **`production`** |
| SHA-256 | `7f7599d0250ed8485fd120aa108acca1e3855ff514f9cb3044d5ea2eaaa4dfe8` |
| Certificado de firma | `635d20f2…ccd5`, **el mismo que el 11** |
| Tamaño | `103 811 666` bytes |

En **Pruebas el 25 se compiló unas horas después**, y el motivo es §10.6: la página de descargas de
Pruebas era la única que seguía apuntando la tarjeta de Producción al servidor equivocado, arreglarla
exige desplegar ese entorno, y desplegarlo sin un binario nuevo le habría roto la subida de
fotografías a la 24 que el equipo lleva instalada — porque ahí el almacenamiento **sí** funciona. En
producción eso da igual: responde `BLOCKED_EXTERNAL_CONFIG` mientras falte la credencial que §10.7
precisa, así que hoy no sube ninguna fotografía por ninguna versión.

### 10.5 Y el binario del corte acabó siendo el 13 (17 diciembre 2026)

Dos compilaciones el mismo día, y la segunda es una decisión más que una corrección.

La 12 se compiló por la mañana para que una fotografía pudiera entregarse (§10.4). Por la tarde,
mirando el teléfono de ensayo para reproducir lo que la brigada reportó, apareció lo que de verdad
había pasado: el contador de pendientes **suma los borradores** —a propósito, porque un borrador es
trabajo y por eso bloquea cerrar sesión— y la etiqueta prometía que sincronizar lo bajaría. Ninguna
conexión termina una ficha a medias. El número era honesto; la promesa no. Peor en los dos sitios
que **bloquean** —cambiar de vía, cerrar sesión—, donde la frase mandaba hacer lo único que no
desbloquea.

Compilar otra vez el mismo día cuesta doce minutos. Entregarle a la brigada, el día que sale, un
binario con el defecto que ella misma reportó, teniendo la corrección integrada, costaba otro día de
campo.

| | Producción |
|---|---|
| Fichero | `eia-field-produccion-13.apk` |
| `versionCode` | 12 → **13** |
| Identidad | `ec.eiastudio.field.prod` · destino `production` |
| SHA-256 | `f72d95ae675fefa8dd388178d36f47c33dc228ff28dd50c8d5437c419c16e82b` |
| Certificado de firma | `635d20f2…ccd5`, **el mismo que el 12, el 11 y el 10** |
| Tamaño | `103 812 462` bytes |

Comprobado dentro del paquete, con la 12 como **control negativo** y buscando en UTF-16 porque
Hermes guarda así toda cadena acentuada: las tres frases nuevas están en el 13 y no en el 12, y las
dos viejas están en el 12 y no en el 13. Seis comprobaciones, seis en el sentido esperado.

La 12 **se queda publicada** y la página conserva su huella: es el binario con el que se verificó el
camino de la fotografía, y retirarla rompería el contraste.

### 10.6 El 25 de Pruebas, y la página que nadie había mirado (17 diciembre 2026)

Con producción ya servida y comprobada, quedaba una página: la de **Pruebas**. Sigue siendo la imagen
anterior, así que su tarjeta de Producción **todavía apuntaba al servidor de pruebas** — el defecto
original, en la página que el equipo venía usando. Los manuales ya mandan a la de producción, pero un
marcador guardado o un QR fotografiado de la vieja sigue llevando a la aplicación equivocada.

| | Pruebas |
|---|---|
| Fichero | `eia-field-pruebas-25.apk` — compilada, publicada en el servidor y **nunca anunciada**: ver §10.7 |
| `versionCode` | 24 → **25** |
| Identidad | `ec.eiastudio.field` · rótulo *EIA Field Pruebas* · destino `staging` |
| SHA-256 | `7f83656915688ce56c0d02d1586195bdb1b44de2c16e7ec5cde211758fdc8477` |
| Certificado de firma | `8d307589…f4c5`, **el mismo que el 24, el 23 y el 22** |
| Tamaño | `103 812 454` bytes |

**Y una corrección sobre cómo se comprueba un QR.** `cv2.QRCodeDetector` no leyó el código de esta
dirección a ninguna de las escalas que venían funcionando, y la tentación era darlo por bueno porque
«el de producción sí se lee». Se comprobó de dos maneras independientes en su lugar: el trazado SVG
se **vuelve a leer** como lo leería un navegador y reconstruye la matriz de la biblioteca celda por
celda, y la matriz, ampliada con una zona de silencio mayor, **sí** decodifica —a escala 20 y con
borde de 10 módulos— a exactamente esa dirección. El fallo era del detector, no del código; sin la
segunda comprobación habría sido imposible saberlo.

### 10.7 El botón de la fotografía, y por qué los definitivos son el 14 y el 26 (17 diciembre 2026)

Una auditoría del código integrado encontró lo que tres compilaciones de ese día no arreglaron.
`apps/field/App.tsx` componía el rótulo de la pestaña inferior así:

```tsx
const pending = countPendingWork(pendingWork);
label={pending > 0 ? `${t("mobile.syncNow")} (${pending})` : t("mobile.syncNow")}
```

Es decir: **«Sincronizar ahora» + el total que incluye borradores**. El botón exacto de la fotografía
de la brigada. La corrección del 17 por la mañana (#184) arregló las cadenas del catálogo —el chip,
Ajustes, el centro, las negativas de cierre de sesión y cambio de vía— y dejó intacta la única
*composición*, que ningún test cubría.

**Y por eso la comprobación que se hizo no podía encontrarlo.** Verificar la 13 buscando cadenas
dentro del paquete dio seis de seis en el sentido esperado, porque todas las cadenas que ese botón
usa ya eran correctas. El defecto no estaba en ninguna palabra: estaba en unirlas a un número. Una
búsqueda de texto no puede ver una concatenación, y presentar «seis de seis» como prueba de que la
incidencia estaba resuelta fue una conclusión más amplia que la evidencia.

La corrección vive ahora en `apps/field/src/core/sync-tab.ts`, junto a los dos contadores, y tiene su
propio archivo de pruebas con control negativo —que reproduce literalmente `Sincronizar ahora (13)`
en los dos idiomas—. La regla: la pestaña promete **sólo lo que una petición entregaría**
(`retryableNow`), y cuando no hay nada que entregar pero el teléfono sigue guardando trabajo dice
*Sin cerrar (n)*, sin verbo. `countPendingWork` no se tocó: es lo que protege el trabajo local.

| | Producción | Pruebas |
|---|---|---|
| Fichero | `eia-field-produccion-14.apk` | `eia-field-pruebas-26.apk` |
| `versionCode` | 13 → **14** | 25 → **26** |

**Por qué no se reemplazan el 13 y el 25.** El 13 está publicado y descargado; el 25 está en el
servidor bajo ese nombre. Volver a compilar bajo el mismo código y sustituir los bytes dejaría dos
binarios distintos llamándose igual, y la huella publicada dejaría de identificar nada. El siguiente
código cuesta un minuto; deshacer esa confusión, no.

### 10.8 El croquis, el visor y por qué los definitivos son el 15 y el 27 (17 diciembre 2026)

La tercera edición de la ficha de áreas afectadas y el apartado del croquis llegan al teléfono en
estos dos binarios, compilados en local sobre `eca7f0d` —el último commit del frente A y del
croquis— y verificados con `pnpm field:verify-apk` contra su entorno.

| | Producción | Pruebas |
|---|---|---|
| Fichero | `eia-field-produccion-15.apk` | `eia-field-pruebas-27.apk` |
| `versionCode` | 14 → **15** | 26 → **27** |
| SHA-256 | `ac4598deff49d00b0c3a44d6e7f37cb0f7c29b61403b89a84876873b04cebd90` | `d7e612036e24c032f532abf3b83a53984e913c06081547a3458fe838b0cc48f8` |

Qué traen: el apartado **3.4 CROQUIS DEL PREDIO – ÁREA DE TERRENO Y CONSTRUCCIÓN AFECTADOS**, con
*Tomar fotografía*, *Elegir imagen del teléfono* y *Adjuntar PDF*; la distinción entre las tres en
pantalla y en el libro de Excel; y **sólo la fotografía tomada con la cámara lleva posición** — una
imagen de la galería o un PDF no reciben una ubicación inventada, y una comprobación de base lo
impide.

**Comprobado abriendo sus pantallas, no buscando cadenas en el binario.** Pruebas 27 instalada en
`emulator-5558`, sesión de técnico, predio 33, ficha de áreas afectadas, apartado 7 de 24: el
apartado 3.4 aparece tras *2.3 ACTIVIDAD ECONÓMICA DEL PREDIO* con los tres botones; se adjuntó una
imagen de la galería y el teléfono la rotuló **«Imagen elegida · Guardado en el teléfono ·
pendiente de enviar»**. La entrega al servidor **no** se pudo comprobar en esa sesión: pruebas
todavía no tenía la migración 0086, y el teléfono hizo lo correcto —conservar el archivo sin
afirmar que lo había enviado—. Esa mitad se comprueba tras el despliegue.

**Un hallazgo del propio emulador, corregido en el mismo binario no:** el rótulo del título decía
*«Título de la ficha, como lo entregó la consultoría»*, y al retirar *«/ ADQUISICIÓN DE TIERRAS»*
pasó a atribuir a la consultoría un título que el producto había acortado. Corregido en `f5c990c`,
**posterior** a estos dos binarios: el rótulo correcto llega en el siguiente código. Y TD-192 mide lo
que ningún binario arregla: un teléfono que ya tiene la definición conserva el título antiguo hasta
su siguiente descarga de paquete.

### 10.9 El 28 y el 16, y un 404 que no era del fichero (18 diciembre 2026)

Los dos binarios del cierre: traen el rótulo del título corregido (`f5c990c`) y, sobre ellos, se
construyó la comprobación del hueco que el emulador encontró.

| | Producción | Pruebas |
|---|---|---|
| Fichero | `eia-field-produccion-16.apk` | `eia-field-pruebas-28.apk` |
| `versionCode` | 15 → **16** | 27 → **28** |
| SHA-256 | `fb709f3daeb3ef420bdd498a780b4354b6cac57088a4773b6628436a8620ffd4` | `63a4d5acfc7890afa4497ddf8fe0012c7ab8c0ed893b954515f8741a9b80b357` |

Los dos pesan **exactamente** lo mismo, 103 886 270 bytes, lo que parece un fallo de la compilación
—la de producción reusando la salida de pruebas— y no lo es: `pnpm field:verify-apk` da paquetes
distintos (`ec.eiastudio.field` y `ec.eiastudio.field.prod`), rótulos distintos, esquemas distintos,
entornos distintos y huellas distintas. La coincidencia es del alineado del ZIP. Se comprueba con la
herramienta, no con `ls`.

**Y un hallazgo operativo que costará media hora a quien no lo sepa.** Copiar un APK al directorio
montado **no basta**: Next.js lee `public/` al arrancar, así que un fichero añadido después responde
**404** mientras el contenedor siga en marcha. Comprobado petición a petición: con el 27 y el 15
sirviendo 200, el 28 y el 16 daban 404 desde el mismo directorio, con su `sha256sum` correcto en
disco. Tras reiniciar el servicio, 200 los cuatro. Publicar un binario son dos pasos: copiarlo y
reiniciar el web.

La página `android.html` se pone al día con los dos códigos, las dos huellas del fichero, la fecha, y
**los dos códigos QR regenerados** — comprobados decodificándolos, no mirándolos: cada uno devuelve
exactamente la URL de su tarjeta. La tarjeta de *Demo* no se tocó.

### 10.10 El 29 y el 17: el título llega al teléfono (18 diciembre 2026)

Los binarios que cierran la petición de coordinación **en el teléfono**, no sólo en la web.

| | Producción | Pruebas |
|---|---|---|
| Fichero | `eia-field-produccion-17.apk` | `eia-field-pruebas-29.apk` |
| `versionCode` | 16 → **17** | 28 → **29** |
| SHA-256 | `7539c55505d6a379b023c22896fd2ca4b38e923edeaaa563ba5042d346297249` | `9f79bac4f43f4c8999cbd746329254bdb1315a23b54d1b0b3232401201f71345` |

**Comprobado abriendo sus pantallas, en `emulator-5558`, contra pruebas desplegado.** Instalado el
29 encima del 27 —misma firma, la base cifrada se conserva—, *Ajustes* enseña la tarjeta nueva
*Formularios de este teléfono*; al pulsar **Traer los formularios de nuevo** responde *«Formularios
al día con el servidor.»*; y al abrir la ficha de áreas afectadas del predio 33 el título es
**FICHA DE LEVANTAMIENTO DE INFORMACIÓN PARA ÁREAS AFECTADAS**, bajo el rótulo **TÍTULO DE LA FICHA
EN EL OPERATIVO**. Antes de esa pulsación, con el mismo binario, el teléfono enseñaba el título
largo: es el hueco que TD-192 describe y lo que este control cierra.

El borrador abierto sigue ahí y se abre: 24 apartados, 79 preguntas, versión v1 —la campaña de
pruebas no se movió de versión a propósito—.

La página de descarga apunta ahora al 29 y al 17, con sus huellas y sus dos códigos QR regenerados y
**decodificados**. El 28 y el 16 siguen servidos bajo su propio nombre: un binario publicado no se
sustituye.


### 10.11 El 30 y el 18: el cliente aprende a leer una pareja (18 diciembre 2026)

Esta compilación **no es rutina**: el cliente cambió. La socioeconómica declara ahora una pareja de
preguntas —la coordenada X y la Y, que se responden juntas o no se responden— y el paquete de campo
**niega la descarga** a un binario que no sepa leer esa regla, con *actualización requerida*, en vez
de entregarle una definición a la que le falta en silencio una condición. El 29 y el 17 no la
declaran: `supports.pairRules` es nuevo.

| | Pruebas | Producción |
|---|---|---|
| Paquete | `ec.eiastudio.field` | `ec.eiastudio.field.prod` |
| Código | **30** | **18** |
| Versión | 1.1.0 | 1.1.0 |
| SHA-256 | `30c131c30888ca6e985a9df4bd150415a3ee2160010a5b54249445e914dbc548` | `b9e817ca6141ec421c951caaacc01081a11576a4093ce01cab81e1c1b1dc6a6d` |
| Firma (SHA-256) | `8d307589ccd07f4a93cef7353272ec2224ff2ab482a95df68abaad4fe398f4c5` | `635d20f2000e23a4f36b761ea78fc88b73c0f6e7327defc7e85cf41e3ef8ccd5` |

Compiladas en local —la cuota de compilación en la nube del plan gratuito está agotada hasta el 1 de
enero de 2027—, con JDK 17, y verificadas una a una con `pnpm field:verify-apk`: paquete, código,
versión, URL del servidor y huella del certificado, **8 comprobaciones cada una, las 8 en verde**.

**Conserva el trabajo.** El 30 se instaló encima del 29 en `emulator-5558` con `install -r`, sin
desinstalar. Al abrirlo seguían la sesión, Bramadora – La Alegría, el predio 33 con su borrador y
sus dos fichas disponibles, *Nada pendiente de envío* y *1 sin cerrar*; el diagnóstico lee *Esquema
local: v16* y *Entorno: STAGING*. Actualizar conservando los datos **no equivale a limpiarlos**, y
este apartado no afirma lo contrario: la limpieza del emulador se registra aparte.

La página de descarga apunta ahora al 30 y al 18, con sus huellas y sus dos códigos QR regenerados y
**decodificados de vuelta desde el propio HTML**. El 29 y el 17 siguen servidos bajo su propio
nombre: un binario publicado no se sustituye.

### 10.12 El 31 y el 19: lo que se teclea es lo que se guarda (18 diciembre 2026)

| | Pruebas | Producción |
|---|---|---|
| Paquete | `ec.eiastudio.field` | `ec.eiastudio.field.prod` |
| Código | **31** | **19** |
| Versión | 1.1.0 | 1.1.0 |
| Bytes | 103 907 562 | 103 907 566 |
| SHA-256 | `9ff867a311e07532565345c8c7dab5f4fab9f369dcd73677ac64a55bc05b8ae7` | `b130b3ca3a9ca38160be17d1460203e9e6f9409885961e86cb97e95e3af3d904` |
| Certificado | `8d307589ccd07f4a93cef7353272ec2224ff2ab482a95df68abaad4fe398f4c5` | `635d20f2000e23a4f36b761ea78fc88b73c0f6e7327defc7e85cf41e3ef8ccd5` |

`pnpm field:verify-apk`: **OK · 8 comprobaciones** cada uno, contra su entorno.

#### Por qué no es rutina

Lo encontró la aceptación del 18 de diciembre en el emulador, no la lectura del código. Al
ejercitar los tres cambios de la socioeconómica, dos valores del **mismo envío** llegaron
recortados al servidor: una coordenada tecleada `-9512345.25` llegó como `-9512345`, y un texto de
veintiún caracteres llegó con diecinueve. Los dos perdieron **exactamente las dos últimas
pulsaciones**, y eso descartó el teclado, el parser —`parseWrittenNumber("-9512345.25")` da
−9 512 345,25— y el límite de 120 caracteres del campo.

Cada pulsación llamaba a `saveAnswer` (o a `saveLooseAnswer`) y cada llamada abría sus escrituras
**a la vez** que las anteriores. Varias seguidas —al pegar un texto, o al teclear deprisa la última
cifra antes de cerrar la ficha— pueden terminar fuera de orden, y la fila queda con el valor viejo.
**La pantalla no lo delata**: lo que se ve vive en estado de React, que sí está ordenado, así que el
técnico lee lo correcto y el estudio recibe otra cosa.

El arreglo es una cola por ficha (`apps/field/src/db/write-queue.ts`): las escrituras se aplican en
el orden en que se pidieron. Dos fichas abiertas no se esperan la una a la otra, y el fallo de una
escritura no arrastra a la siguiente.

#### Qué significa para los códigos 30 y 18

Los llevan el defecto. Siguen firmados y siguen instalables, pero **una coordenada con decimales
capturada con el 30 o el 18 debe revisarse en la web antes de dar la ficha por buena**. Por eso esto
es un código nuevo y no una reescritura del binario ya distribuido: un APK publicado no se
sobrescribe.

#### Cómo se comprobó

Con un controlador de base que resuelve las escrituras **al revés** a propósito —la primera llamada
tarda más que la última, que es lo peor que puede pasar—, sobre las dos rutas reales de guardado y
con los dos valores concretos que se perdieron. Quitada la cola, **tres de las cinco**
comprobaciones fallan; puesta, pasan las cinco. `pnpm test:unit` **1 867**.

Compilación local con JDK 17, igual que el 30 y el 18; la cuota de compilación en la nube del plan
gratuito sigue agotada hasta el 1 de enero de 2027.
