# Changelog

All packages share one version. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/); before 1.0, a minor
version may change the API.

## [Unreleased]

- `pack-vi`, `pack-sr`, `pack-my`: phone numbers with a bracketed country, area or network code, or a `(0)` after the country code, are masked whole (`(028) …`, `(+381) …`, `+60 (0)12 …`).
- `@platno/determask-pack-vi`: `vi.date-of-birth` masks a day-first date beside a birth word ("ngày sinh", "sinh ngày", "DOB" …) as `DATE_OF_BIRTH`; other dates stay as they are.
- `@platno/determask-pack-sr`, `@platno/determask-pack-vi`: a labelled JMBG or CCCD that fails its check is masked, with `attrs.checksum = "unverified"`; without a label it is left as before.
- Tests: the seeded property tests have a 30 s timeout, so they do not time out on a loaded machine; their case counts are unchanged.
- Known values match by code point, through one Aho-Corasick automaton, and
  a match includes the combining marks after its last letter: a decomposed
  "Hoà" no longer leaves its accent in the masked text (D6).
- `foldText(text, "digits")`: a view for numeric patterns that folds each separator run between two digits to one "-", with offsets back to the original text.
- `@platno/determask-core`: `config.ruleSets` runs hotword, exclusion and adjustment rules in declared order, clamping the score to [0, 1] after each one.
- `maskJson` propagates a detected value across every string: one labelled in one field or message is masked, with the same placeholder, where it is repeated bare in another (D11).
- CI checks that the built core gives byte-identical output on Node, Bun and in a headless browser, over a shared set of fixtures (`pnpm parity`).
- `@platno/determask-core/determask.schema.json`: a published JSON Schema for
  the configuration, generated from the code, that states every default.
- `@platno/determask-core`: a rule set's `overlap` picks how its entities' overlapping findings resolve: `union` (still the default), `merge-contained`, `trim` or `ordered` (D10).
- Every built-in pattern is proven free of ReDoS by a static lint and timed
  at n and 4n on inputs built for it; either failing fails `pnpm check` (R10).
- `@platno/determask-core`: a format character (zero-width space, soft hyphen …) inside a name, an email address or a number no longer hides it: such text is read a second time with those characters folded to nothing.
- `@platno/determask-core`: with `format: "json"`, `restore` and `createStreamRestorer` also restore a placeholder whose brackets are written as the JSON escapes `\u27e6` and `\u27e7`, even split across chunks; strict mode throws on one that is not in the map. `anonymize` and `maskJson` withhold input that already holds one.

## [0.1.0-alpha.0] — 2026-11-30

The first published version, under the owner's npm organisation: every
package is `@platno/determask-*`. Every package is new. Each package loads
with `import` and, on Node 22 or later, with `require()`: its export map
has a `default` condition, so CommonJS loaders such as tsx resolve it.

### @platno/determask-core

- `createEngine(config, { packs, recognizers })` with `analyze` →
  `anonymize` → `restore`. Unknown config keys, bad entity ids and bad
  spans throw instead of being ignored.
- Folded matching view with an offset map back to the original text:
  case, accents, `đ→d`, full-width forms, format characters, every
  script's decimal digits, and Cyrillic ↔ Latin on the Serbian standard.
- Unicode-aware word boundaries, per edge; a label glued to a number is a
  boundary (`CCCD001099012345`).
- `knownValues`: values you already hold, matched folded and, for
  numbers, whatever their grouping.
- Typed, numbered placeholders (`⟦PHONE_NUMBER_1⟧`), the same value
  getting the same placeholder; union overlap resolution; strict restore
  that escapes for `text`, `html` or `json`; placeholder-shaped input is
  withheld.
- Recognizer toolkit: `patternRecognizer` (pattern score, validator,
  context and before-only anti-context, per-entity thresholds) and
  `checkExamples` for the required examples.
- Fails closed: `ConfigError`, `WithheldError`, `RestoreError`; a
  recognizer that throws withholds the text. The engine refuses to load
  when `config.locales` names a locale no loaded recognizer serves, or a
  per-entity threshold names an entity nothing reports; a locale passed to
  `analyze` that no loaded pack is made for runs every recognizer instead
  of silently skipping them; locales match ignoring case and script (#7).
- Linear in the length of the text: analyze, anonymize and restore, with
  a scale gate in CI (#8).
- A value detected once and vouched for by a validator or context word is
  masked everywhere in the document (#9).
- Word boundaries in scripts written without spaces: names glued to
  particles in Japanese, Korean, Chinese and Thai are masked (#10).
- `maskJson` / `restoreJson` for structured data, one placeholder map
  across every field; a tested Sentry `beforeSend` recipe in
  `examples/sentry` (#12).
- A pattern that matches the empty string is refused at construction (#13).
- `createStreamRestorer` restores a streamed LLM or MT response chunk by
  chunk, holding back a split placeholder and throwing if the stream ends
  inside one (#14).
- Folding maps letters people type without their diacritic: ß→ss,
  Turkish ı→i, ø, ł, þ, æ, œ, Greek final ς, Arabic ة and ى, and drops
  the tatweel; every dash folds to "-", so "0912–345–678" is grouped like
  "0912-345-678" (#15).
- An anti-context word rejects a value only when it is the nearest label:
  "Invoice sent to the patient, HP 9123 4567" masks the phone (#17).

### Locale packs

- `@platno/determask-pack-core`: email (quoted local parts too, #13), URL, IPv4,
  IPv6, payment card (Luhn and IIN brand), IBAN (MOD 97-10).
- `@platno/determask-pack-vi`: CCCD, legacy CMND, MST tax code, BHYT, BHXH, phones.
- `@platno/determask-pack-sr`: JMBG, PIB, bank account (MOD 97), LBO, phones.
- `@platno/determask-pack-sg`: NRIC/FIN (an unverified check letter is still
  masked), postal codes, phones, passports.
- `@platno/determask-pack-my`: MyKad (date of birth and JPN place-of-birth codes;
  an unlisted code is still masked), phones, passports (#16).

### Not in this version

Names, addresses and dates; operators other than placeholders; the MT
lane; published recall figures. See [ROADMAP.md](ROADMAP.md).

[0.1.0-alpha.0]: https://github.com/platno/determask/releases/tag/v0.1.0-alpha.0
