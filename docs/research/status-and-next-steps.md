# Status and next steps

What determask has built, against what [README.md](../../README.md) and
[ROADMAP.md](../../ROADMAP.md) promise, and what to do next.

Snapshot: 2026-12-22, commit `5ffbf0b`, version `0.1.0-alpha.0`. On that
commit `pnpm claims` reports 46 claims passing and 22 `todo`. The ledger is
the live source; this page is a reading of it on one day.

**In short.** The engine, the recognizer toolkit and five packs of
identifiers and phones work and are tested. Two of the README's four
first-class features are not delivered: `protect` and measured recall. A
third, `withhold`, lacks its residual check. Names, addresses and dates are
not detected in any pack, so they leave in clear unless the caller passes
them as `knownValues`.

## How to read the tables

- **Built**: a test asserts the behaviour. **Partial**: some of the claim is
  tested, and the row says what is missing. **Gap**: promised, not built.
- **ledger** is `packages/core/test/claims.test.ts`; ids such as `R4` or
  `D11` are its test names. `todo` means the ledger lists it as not built.
- Other test files are written short: `core/test/json` is
  `packages/core/test/json.test.ts`, and `pack-vi/test` is
  `packages/pack-vi/test/pack.test.ts`.
- **Probe** marks behaviour observed by running the built packages for this
  page. No test covers it yet.

## README: "What works today"

| Claim | Status | Proof |
|---|---|---|
| Known values match across case, accents, `đ→d` and whitespace | Built | ledger `R1`, `R9` |
| … across full-width forms, format characters, any script's digits, Cyrillic ↔ Latin | Built | ledger `R9`; `core/test/fold` |
| … when glued to particles in Japanese, Korean, Chinese and Thai | Built | ledger `D5/F5`; `core/test/knownValues` |
| … for numbers, whatever their grouping | Built | ledger `D11` |
| Known values propagate through the whole document | Built | ledger `R2` |
| A detected value vouched for by a validator or context word propagates too | Built | ledger `D11`; `core/test/recognizers` |
| Typed, numbered placeholders | Built | ledger `D18` |
| Overlaps resolve as a union | Built | ledger `D10`, `F6` |
| Strict restore, escaping for HTML or JSON | Built | ledger `R13` |
| `maskJson` / `restoreJson`, one map across fields | Built | ledger "masks structured data with one map"; `core/test/json` |
| Pluggable recognizers and packs, with locale selection | Built | ledger `R12`, `D15` |
| Score thresholds | Built | ledger `D7`; `core/test/engine` |
| Bad config, bad spans, failing recognizers and planted placeholders fail closed | Built | ledger `R4`, `D14`, `D20`, `F13` |
| 100% line and branch coverage, enforced | Built | thresholds in `vitest.config.ts`; `pnpm test` in `.github/workflows/ci.yml` |
| Seeded randomised property tests | Built | `core/test/properties` |
| Recognizer toolkit (`patternRecognizer`, `checkExamples`) | Built | ledger `D7`, `D8`, `D9`, `D20`; `core/test/pattern` |
| Each pack detects what its own README lists | Built | "every embedded example holds (D20)" in `pack-core/test`, `pack-vi/test`, `pack-sr/test`, `pack-sg/test`, `pack-my/test` |

## README: promises made elsewhere on the page

The README lists its main gaps under "Not built yet", but other sections
describe some of the same features in the present tense.

| Claim | Status | Proof |
|---|---|---|
| Names are detected | **Gap** | README "Not built yet"; ledger `F16` todo. Works today only through `knownValues` (`R1`) |
| Addresses are detected | **Gap** | README "Not built yet"; no address recognizer in any `packages/*/src/recognizers.ts`; no ledger entry. `SG_POSTAL_CODE` is the only address part found |
| Dates, including dates of birth, are detected | **Gap** | README status note; no date recognizer in any `packages/*/src/recognizers.ts`; no ledger entry |
| `protect`: the values a domain needs are never masked | **Gap** | ledger `R3`, `D12` todo; `protect` is an unknown key to `packages/core/src/engine.ts`. Vitals survive today because nothing matches them (`pack-vi/test`), not because they are protected |
| `withhold` on a recognizer error or unsupported input | Built | ledger `R4` |
| `withhold` on a residual-check hit | **Gap** | ledger `R4` todo; `anonymize` in `packages/core/src/engine.ts` never rescans its output |
| Every release publishes recall, FN per 100k tokens and over-masking | **Gap** | ledger `R5` todo; `CHANGELOG.md` "Not in this version". `0.1.0-alpha.0` has no figures |
| Locale packs: Vietnamese, Serbian, Singapore, Malaysian | Partial | Identifiers and phones built (the four pack tests). The README also says packs know "names, addresses": none does |
| Locale pack: US | **Gap** | No `packages/pack-en-us`; ledger `R12` todo names en-US for M4 |
| Domain packs: clinical, logs, commerce/support | **Gap** | ledger `D12` todo; no `packages/domain-*` |
| Presets combining a locale and a domain | **Gap** | `extends` is an unknown key to `packages/core/src/engine.ts`; no ledger entry |
| A declared locale nothing serves refuses to load; an unknown one runs every recognizer | Built | ledger `D15`, `D15/D14` |
| Spans with scores and a rule trace; any span list accepted | Built | ledger `R6`, `R7` |
| Operators: mask, hash, encrypt, surrogate, date-shift, generalize | **Gap** | ledger `R14` todo. Only the placeholder exists; "withhold" exists as an error, not a per-entity operator |
| Normalized views with UTF-16 offset maps | Built | ledger `R8`, `R9`, `D3` |
| Built-in patterns are ReDoS-safe | Partial | `scripts/redos-lint.mjs` times all 38 on hostile input; no static analysis yet (ledger `R10` todo) |
| User-supplied patterns run on a linear-time engine | **Gap** | ledger `R11` todo; `packages/core/src/pattern.ts` compiles them with the native `RegExp`. Probe: `(?:a+)+b` took 22 ms on 22 letters and 88 ms on 24 |
| An unknown placeholder is an error on restore | Built | ledger `R13` |
| Altered or dropped placeholders are detected (README: "milestone M3") | **Gap** | ledger `R13` todo. Probe: `[[PERSON_1]]` and a missing placeholder both restore without an error |
| MT lane: `<span translate="no">`, kinship words kept as gender cues | **Gap** | ledger `R15` todo; no `packages/mt` |
| Streaming restore | Built | ledger "restores a stream split inside placeholders"; `core/test/stream` |
| The README's API example runs byte for byte | Built | ledger "masks, then restores, the README example"; `scripts/smoke.mjs` |
| Sentry recipe | Built | `examples/sentry/before-send.test.ts` |
| No runtime dependencies, no network calls, no dynamic code | Built | ledger `D1` |
| Node, Bun and Deno give the same output | Built | ledger `D1`; `runtimes` job in `.github/workflows/ci.yml` |
| Published on npm with provenance | Not checked | `.github/workflows/release.yml` does it; this page did not query the registry |

## ROADMAP: milestone by milestone

| Milestone and item | Status | Proof |
|---|---|---|
| **M0** Licence, notices, DCO, security policy | Built | ledger `D21` |
| **M0** Provenance rule, no-ML policy | Built | `CONTRIBUTING.md` §2 and §3 (policy, checked in review) |
| **M0** CI with typecheck, tests, ReDoS and timing gates | Built | `.github/workflows/ci.yml` |
| **M1** Types, normalizer, offset maps, folded view | Built | ledger `R8`, `R9`; `core/test/fold` |
| **M1** Separate digit/punctuation view for numeric patterns | Partial | Patterns read the folded view, so other scripts' digits work (`pack-core/test`, "Arabic-Indic or Devanagari"). There is no second view; ledger `R9` todo |
| **M1** Regex runner: native for built-ins | Built | `core/test/pattern` |
| **M1** Regex runner: re2js for user patterns, plus its benchmarks | **Gap** | ledger `R11` todo |
| **M1** Aho-Corasick | Partial | Built for known values and propagation (`core/test/properties`, "one-pass matching"); no dictionaries yet; ledger `D6` todo |
| **M1** Keyword prefilter | **Gap** | `analyze` in `packages/core/src/engine.ts` runs every recognizer the locale selects; no ledger entry |
| **M1** Scoring: validator, context, threshold | Built | ledger `D7`, `D8`, `D9` |
| **M1** Ordered rule sets and the likelihood clamp vector | **Gap** | ledger `D7` todo |
| **M1** Overlap strategies beyond `union` | **Gap** | ledger `D10` todo |
| **M1** Fail-closed errors, rule trace | Built | ledger `D14`, `R6` |
| **M1** JSON Schema (moved here from M0) | **Gap** | ledger `D20` todo |
| **M1** Identical output in browsers (exit criterion) | **Gap** | ledger `D1` todo |
| **M2** CCCD, CMND, MST, BHYT, BHXH, phones | Built | `pack-vi/test`. Phones use the numbering plan, not libphonenumber-js (`packages/pack-vi/README.md`) |
| **M2** Email, URL, IP | Built | `pack-core/test` |
| **M2** Dates and DOB | **Gap** | `packages/pack-vi/README.md` "Not covered yet" |
| **M2** Address chain | **Gap** | `packages/pack-vi/README.md` "Not covered yet" |
| **M2** Plates, bank accounts, passport, GPLX | **Gap** | `packages/pack-vi/README.md` "Not covered yet". Probe: a labelled example of each passes in clear |
| **M2** Names | **Gap** | ledger `F16` todo |
| **M2** Known values, propagation, anti-context | Built | ledger `D11`, `D8` |
| **M2** Protected clinical values | **Gap** | ledger `R3`, `D12` todo |
| **M2** Unknown validator name refuses to load | **Gap** | ledger `F14` todo. Validators are functions today, so there are no names to mistype |
| **M2** Exit probes: note masks, numbers-only text untouched, vitals survive | Partial | `pack-vi/test`, "end to end". They pass with the name supplied as a known value |
| **M3** Placeholder operator, strict restore, HTML escaper | Built | ledger `D18`, `R13` (delivered early) |
| **M3** Sealed map | **Gap** | ledger `D18` todo |
| **M3** Literal escaping | **Gap** | Placeholder-shaped input is withheld instead (ledger `R4`), which is safe but refuses the text |
| **M3** Span wrapper, post-MT validator, gender metadata, Translation v2 check | **Gap** | ledger `R13`, `R15` todo |
| **M4** US/HIPAA pack and preset | **Gap** | ledger `R12` todo |
| **M5** Evaluation harness and benchmark report | **Gap** | ledger `R5` todo; no `packages/eval` |
| **M6** Keyed operators | **Gap** | ledger `R14`, `D19` todo |
| **M7** Versioned data packs | **Gap** | ledger `D16` todo; `THIRD_PARTY_NOTICES.md` lists no data |
| **M8** Default-deny mode, protected dictionaries | **Gap** | ledger `D13`, `D12` todo |
| **v1.0** API freeze, two real gold sets, security review | **Gap** | Version is `0.1.0-alpha.0`; depends on M5 for the numbers |
| **Any time** Serbian, Singapore and Malaysian packs | Partial | Identifiers and phones built: `pack-sr/test`, `pack-sg/test`, `pack-my/test`. Names and addresses are not |
| **Any time** Domain packs | **Gap** | ledger `D12` todo |
| **Any time** LLM half of `mt` | Partial | Streaming restore built (`core/test/stream`); placeholder-safe prompts are not |

## Where the ledger and the code disagree

- **Four todos are partly built**, so `pnpm claims` understates progress:
  `R9` (numeric patterns), `R10` (timing gate), `R12` (four of the packs it
  names) and `D6` (Aho-Corasick for known values).
- **At least four promises have no ledger entry**, so `pnpm claims` does not show
  them as missing: addresses, dates, presets and the keyword prefilter.
  `docs/TESTING.md` says every promise has one.

## Next steps, ranked

The order follows the roadmap's rule that safety rails come before coverage:
first what can leak without anyone noticing, then what can be measured, then
wider detection. Sizes: **S** is one small PR, **M** is one larger PR or two,
**L** is several PRs.

1. **Withhold on a residual-check hit** (`R4`, M2). Rescan the masked output
   for surviving known values and `@`, then for long digit runs once they can
   be exempted.
   - *Value*: completes the README's third feature, and gives the Studio's
     gate a second check independent of the recognizers.
   - *Risk removed*: `anonymize` trusts the span list it gets. A caller that
     drops a finding gets clear text back with no error.
   - *Size*: M. `anonymize` does not receive the known values today, so its
     options need to grow.

2. **Bring the ledger and README back in line with the code** (`R9`, `R10`,
   `R12`, `D6`). Split the four half-built todos, add entries for addresses,
   dates, presets and the prefilter, and mark unbuilt README features where
   they are described.
   - *Value*: `pnpm claims` becomes a list to plan from.
   - *Risk removed*: an adopter reads "never masked" or "linear-time engine"
     in the present tense and relies on it.
   - *Size*: S. Tests and docs only.

3. **Run user patterns in linear time** (`R11`, M1). Put patterns that did
   not come from a gated pack on re2js.
   - *Value*: keeps a safety invariant `CONTRIBUTING.md` already states.
   - *Risk removed*: one bad custom pattern can hang the process on a short
     input, and the ReDoS gate only sees this repository's packs.
   - *Size*: M. Needs an owner decision first: re2js would end core's "no
     runtime dependencies" claim (`D1`) unless it ships as a separate package.

4. **Detect Vietnamese dates and dates of birth** (M2). Day-first formats,
   with a birth label for DOB.
   - *Value*: the smallest of the three missing categories, and it needs no
     bundled data.
   - *Risk removed*: a date of birth helps identify a patient and leaves in
     clear today.
   - *Size*: M. Visit dates may need to stay readable, so decide whether the
     default masks every date or only DOB.

5. **Build a small evaluation harness** (`R5`, first slice of M5).
   Character recall, false negatives per 100k tokens and over-masking, on a
   synthetic Vietnamese set, run in CI.
   - *Value*: starts the README's fourth feature, and gives steps 6 to 9 a
     before and after.
   - *Risk removed*: name rules get tuned by anecdote, and a recall
     regression ships unseen.
   - *Size*: M. Synthetic numbers track regressions only; `ARCHITECTURE.md`
     forbids quoting them as performance.

6. **Detect Vietnamese names from context** (`F16`, M2). Surname plus an
   honorific, kinship word or label; never capitalisation alone.
   - *Value*: covers people who are not in the record, such as relatives and
     staff, whom `knownValues` cannot.
   - *Risk removed*: the most visible leak today. Probe: "Bệnh nhân Trần Thị
     Bình" passes through unchanged.
   - *Size*: L. Needs a surname list with a permissive licence and a
     provenance entry. Do it after step 5.

7. **Add the protected layer, with one domain** (`R3`, `D12`, M2). Start with
   clinical values, or with logs if the Studio needs them first.
   - *Value*: delivers the README's second feature, and limits over-masking
     as steps 4, 6 and 8 widen detection.
   - *Risk removed*: useful values get corrupted. Probe: with pack-vi loaded,
     a UUID ending in `001099012345` has its tail masked as a
     `VN_PERSONAL_ID`.
   - *Size*: M. A protected value must never suppress a validated identifier
     or a known value.

8. **Detect Vietnamese addresses** (M2, with M7 for the data). Begin with
   chains anchored on street, ward and district words, then add the gazetteer.
   - *Value*: closes the last of the three missing categories.
   - *Risk removed*: a home address identifies a household, and leaves in
     clear today.
   - *Size*: L. Matching both pre- and post-2025 place names needs versioned
     data (`D16`).

9. **Finish the Vietnamese identifiers** (M2). Passport, driver's licence
   (GPLX), licence plate and bank account, each requiring its label.
   - *Value*: completes M2's identifier list with the existing toolkit.
   - *Risk removed*: four labelled identifier types pass in clear today.
   - *Size*: M, and it splits into one S task per identifier. The passport's
     digit count is still a roadmap open item.

10. **Validate placeholders after translation** (`R13`, `R15`, first slice of
    M3). Compare the placeholders sent with those returned, and fail on any
    that is altered, missing or duplicated.
    - *Value*: makes the first consumer's translation path safe to automate.
    - *Risk removed*: a translated note silently loses a patient's name or
      keeps a mangled token.
    - *Size*: M. Leave the sealed map (`D18`) as its own task.

Left out on purpose: the US pack (M4), keyed operators (M6), default-deny
mode (M8), JSON Schema and the browser run. Each matters, but none closes a
leak the first consumer has today. The browser run and JSON Schema are the
first to pull forward, because M1 cannot close without them.
