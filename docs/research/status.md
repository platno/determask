# Status: what is built, what is promised, what to do next

Snapshot of commit `5ffbf0b` (`0.1.0-alpha.0`), taken 2026-12-22. The live
record is the claims ledger, `packages/core/test/claims.test.ts`: when this
page and `pnpm claims` disagree, `pnpm claims` is right.

On this commit `pnpm claims` reports **46 passed, 22 todo**.

**In short.** The engine, the placeholder round trip and the national-number
recognizers work. Names, addresses and dates are not detected, nothing
re-checks the masked output, and patterns a user supplies can still hang the
process. M1 is not finished, although parts of M2 and M3 are already built.

## Features

- **Built**: the behaviour is asserted by a test.
- **Partial**: some of the promise works; the last column says what is missing.
- **Promised only**: no code.

`R…`, `D…` and `F…` are claim ids, as `pnpm claims` prints them; "todo" means
the entry is an `it.todo`. `core/` is short for `packages/core/`.

### Engine

| Feature | State | Shown by | Missing |
|---|---|---|---|
| Known values: case, accents, script, whitespace, number grouping | built | R1, R2, D11 | |
| A vouched value is masked everywhere in the analysed text | built | D11; `core/src/propagate.ts` | |
| Analyze gives scored, traced spans; anonymize takes any spans | built | R6, R7, D2 | |
| Offsets in the original string, astral text included | built | R8, D3 | |
| Unicode word boundaries, unspaced scripts included | built | D5/F5 (two entries) | |
| Pattern recognizers: score, validator, context, threshold, required examples | built | D7 (scores), D8, D9, D20 (examples), F2; `core/src/pattern.ts` | |
| Packs plug in; an unknown locale runs every recognizer | built | R12 (plug in), D15, F15 | |
| Fail closed on recognizer errors, bad spans, bad config | built | R4 (first two), D14, D15/D14, D20 (unknown keys), F13 | |
| Findings and errors carry no text | built | D17 | |
| Linear in the text length | built | `scripts/scale-lint.mjs`, run by `pnpm check` | |
| Folded matching view | partial | R9 (two built, one todo) | The separate digit/punctuation view for patterns |
| Aho-Corasick matching | partial | D6 todo; `automaton` in `core/src/knownValues.ts`, "one-pass matching" in `core/test/properties.test.ts` | Dictionaries (none exist) and the keyword prefilter |
| ReDoS safety of built-in patterns | partial | R10 todo; `scripts/redos-lint.mjs` times 38 patterns at n and 4n | Static lint |
| Overlap resolution | partial | D10 (union, duplicates built; strategies todo), F6, F11 | merge-contained, trim, ordered |
| Same output on every runtime | partial | D1 (Node, Bun, Deno built; browsers todo); `runtimes` job in `.github/workflows/ci.yml` | Browsers |
| User patterns on a linear-time engine | promised only | R11 todo; `patternRecognizer` compiles every pattern with native `RegExp` | |
| Ordered rule sets, clamped at each step | promised only | D7 todo | |
| Published JSON Schema | promised only | D20 todo | |
| Unknown validator name is a load error | promised only | F14 todo; validators are inline functions, so there are no names yet | |
| Residual check on the masked output | promised only | R4 todo | |
| Protected layer and domain packs | promised only | R3 todo, D12 todo; no `packages/domain-*` | |
| Default-deny mode per field | promised only | D13 todo | |
| Presets (`extends`) | promised only | README "Locales and domains"; `extends` is an unknown key in `core/src/engine.ts`; no claims entry | |

### Placeholders, restore and operators

| Feature | State | Shown by | Missing |
|---|---|---|---|
| Typed, numbered placeholders | built | D18 (first), F3, F12 | |
| Strict restore, escaped for text, HTML or JSON | built | R13 (first two), D18 (restore) | |
| Streaming restore | built | "README — streaming restore"; `core/src/stream.ts` | |
| Structured data: `maskJson`, `restoreJson` | built | "masks structured data with one map"; `core/test/json.test.ts` | |
| Sentry recipe | built | `examples/sentry/before-send.test.ts` | |
| Machine-translation lane | partial | R15 todo, R13 (altered or missing) todo; HTML escaping is built (R13) | `translate="no"` wrapper, post-MT validator |
| Input that already looks like a placeholder | partial | R4 (unsupported input): withheld | Escaping it instead (M3) |
| Sealed map (AES-256-GCM) | promised only | D18 todo | |
| Other operators: mask, hash, encrypt, fpe, surrogate, dateShift, generalize | promised only | R14 todo, D19 todo | |

### Detection and evidence

| Feature | State | Shown by | Missing |
|---|---|---|---|
| Email, URL, IP, card, IBAN | built | `packages/pack-core/test/pack.test.ts` | |
| Vietnam: CCCD, CMND, MST, BHYT, BHXH, phones | built | `packages/pack-vi/test/pack.test.ts` | |
| Serbia: JMBG, PIB, bank account, LBO, phones | built | `packages/pack-sr/test/pack.test.ts` | |
| Singapore: NRIC/FIN, postal code, phones, passport | built | `packages/pack-sg/test/pack.test.ts` | |
| Malaysia: MyKad, phones, passport | built | `packages/pack-my/test/pack.test.ts` | |
| Every locale pack ships tested recognizers | partial | R12 todo; the five pack tests above each run `checkExamples` | en-US (M4) |
| Names | promised only | F16 todo; works only through known values | |
| Addresses, dates and dates of birth | promised only | "Not in this version" in `CHANGELOG.md`; no claims entry | |
| Versioned data packs (gazetteer, name lists) | promised only | D16 todo | |
| Licence, notices, DCO, security policy | built | D21 | |
| Published recall figures | promised only | R5 todo; no `packages/eval` | |

Three todos understate what exists: D6, R10 and R12. Each bundles a built part
with an unbuilt one, so the ledger shows the whole as not built.

## Gaps by milestone

Scope and exit criteria are from `ROADMAP.md`; what shipped is from the
`0.1.0-alpha.0` entry of `CHANGELOG.md`.

### M1 Core engine (current)

Missing from the scope:

- re2js for user patterns, and its astral-offset and throughput benchmarks (R11)
- keyword prefilter (D6)
- ordered rule sets (D7)
- overlap strategies other than union (D10)
- digit/punctuation view for patterns (R9)
- static ReDoS lint (R10)
- JSON Schema, moved here from M0 (D20)

Exit criteria:

| Criterion | Met? |
|---|---|
| Offsets round-trip under property tests | Partly. `core/test/fold.test.ts` checks eight hand-picked strings; the seeded tests cover mask and restore, not the fold's offset map |
| The +1/−1 likelihood clamp vector passes | No. It needs the ordered rule sets |
| Identical output on Node, Bun, browser | Node and Bun in CI; no browser run |

### M2 Vietnamese pack and known values

- **Shipped early:** the identifiers and phones in the table above, known
  values, propagation, anti-context words.
- **Missing recognizers:** names, address chain, dates and date of birth,
  passport, GPLX (driving licence), licence plates, bank accounts.
- **Missing safety:** residual check (R4), protected clinical values (R3, D12),
  validator names checked at load (F14).
- **Differs from the plan:** phones use the national numbering plan directly,
  not libphonenumber-js (`packages/pack-vi/README.md`).
- **Exit criterion not met.** On a synthetic clinic note the CCCD, BHYT and
  phone were masked, but the name, date of birth and address stayed in clear.
  With the name given as a known value, its lowercase unaccented form was
  masked too. The numbers-only probe was untouched, and the note's blood
  pressure, glucose, ICD code and dose survived. The probe, with pack-core and
  pack-vi loaded, locale `vi-VN` and no known values:

  ```text
  in:  BN Nguyễn Văn An, sinh ngày 12/03/1985, CCCD 001085012345, BHYT DN4010123456789, SĐT 0912 345 678, địa chỉ 12 Lê Lợi, P. Bến Nghé, Q.1, TP.HCM. HA 120/80 mmHg, mạch 82, glucose 5.4 mmol/L, ICD E11.9, metformin 500 mg x 2.
  out: BN Nguyễn Văn An, sinh ngày 12/03/1985, CCCD ⟦VN_PERSONAL_ID_1⟧, BHYT ⟦VN_HEALTH_INSURANCE_CARD_1⟧, SĐT ⟦PHONE_NUMBER_1⟧, địa chỉ 12 Lê Lợi, P. Bến Nghé, Q.1, TP.HCM. HA 120/80 mmHg, mạch 82, glucose 5.4 mmol/L, ICD E11.9, metformin 500 mg x 2.
  ```

### M3 Placeholders, restore and MT adapter

- **Shipped early:** placeholders, strict restore, HTML escaping, streaming.
- **Missing:** sealed map, literal escaping, `translate="no"` wrapper, post-MT
  validator, gender metadata, leak canaries, the Translation v2 verification
  and its go/no-go.
- Today strict restore refuses an unknown placeholder, but text where a
  placeholder was dropped, or changed to `⟦ PERSON_1 ⟧`, passes without error.

### M4 and later

| Milestone | State |
|---|---|
| M4 US/HIPAA pack | Not started; no `packages/pack-en-us` |
| M5 Evaluation harness | Not started; no recall or over-masking figure exists |
| M6 Crypto operators | Not started |
| M7 Data packs | Not started; `THIRD_PARTY_NOTICES.md` lists no bundled data |
| M8 Default-deny and protected layer | Not started |
| Domain packs (logs, support) | Not started |
| Extra locale packs | Serbia, Singapore and Malaysia shipped |

## Next steps, ranked

The order follows the roadmap's rule that safety rails come before coverage,
then the first consumer's exposure. Size: **S** is one small PR, **M** is one
substantial PR, **L** is several PRs.

1. **User-supplied patterns run on a linear-time engine, and only gated built-ins run natively (R11, M1)**. Why: `CONTRIBUTING.md` already states this as an invariant, yet `(?:a+)+b` on 40 letters ran past a 20-second limit. Size: M.
2. **A residual check withholds masked output that still holds a long digit run, an `@` or a known value (R4, M2)**. Why: it is the only net under a recognizer that misses, and a fail-closed gate depends on it. Size: M.
3. **Split D6, R10 and R12 into built and unbuilt claims, and add entries for presets, addresses and dates (ledger)**. Why: `pnpm claims` understates three features and omits three promises. Size: S.
4. **Vietnamese names are masked from a surname plus an honorific or other evidence, never from capitals alone (F16, M2)**. Why: a name nobody passed in is the most direct identifier still left in clear. Size: L.
5. **Vietnamese dates of birth and day-first dates are masked, while vitals and doses survive (M2)**. Why: a date of birth passes through today, and it needs no bundled data. Size: M.
6. **Vietnamese passport, GPLX, licence plate and bank account numbers are masked next to their labels (M2)**. Why: all four passed through in a probe, and the recognizer toolkit already supports them. Size: M.
7. **Restore reports every placeholder a translation dropped or altered (R13, M3)**. Why: today a lost name goes unnoticed in the translated note. Size: M.
8. **Ordered rule sets adjust scores, clamped at each step, and pass the +1/−1 vector (D7, M1)**. Why: it is an M1 exit criterion, and later exclusion rules build on it. Size: M.
9. **The smoke test gives identical output in a real browser in CI (D1, M1)**. Why: it is an M1 exit criterion, and the script already avoids runtime-specific APIs. Size: S.
10. **A protected layer keeps values such as UUIDs intact when a weak finding overlaps them (R3, D12, M2)**. Why: a phone-shaped run inside a UUID is masked today, which breaks the id. Size: L.

Step 1 needs a decision first: re2js would be core's first runtime dependency,
which `docs/ARCHITECTURE.md` allows but the D1 claim "no runtime dependencies"
forbids.
