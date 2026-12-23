# Writing a recognizer

A recognizer is data. You describe an identifier — its patterns, how to
validate a candidate, which words make it more or less likely — and
`patternRecognizer` from `@platno/determask-core` turns that into something the
engine runs. Every locale pack is built this way, and so is any recognizer
you write for your own data.

```ts
import { patternRecognizer } from "@platno/determask-core";

export const mrn = patternRecognizer({
  id: "site.mrn",
  entity: "MEDICAL_RECORD_NUMBER",
  locales: ["vi-VN"],
  patterns: [{ name: "eight-digits", regex: "\\d{8}", score: 0.2 }],
  context: ["mã bn", "mã bệnh nhân", "mrn"],
  antiContext: ["số lô", "lot"],
  examples: {
    match: ["Mã BN: ⟪24001234⟫"],
    noMatch: ["Số lô 24001234", "24001234"],
  },
});

const engine = createEngine({ configVersion: 1 }, { recognizers: [mrn] });
```

## How a candidate is scored

```
pattern score  →  validator (gate, may regrade)  →  context boost  →  threshold
```

1. **Pattern.** Each regex match is a candidate with the pattern's `score`.
2. **Validator** (optional). `validate(folded, original)` returns `false`
   to reject the candidate, `true` to keep its score, or
   `{ score, attrs, note }` to regrade it — a checksum that passes usually
   raises the score, a structure that is only plausible lowers it.
3. **Anti-context.** If an `antiContext` word appears *before* the value,
   and no `context` word stands between it and the value, the candidate is
   rejected. Only before: "invoice 0912345678" is not a phone, "0912345678
   invoice" might still be. And only the nearest label counts: in "Invoice
   sent to the patient, HP 9123 4567" the phone's own label is closer, and
   the phone is masked.
4. **Context.** If any `context` word appears before or after the value,
   the score rises by `contextBoost` (default 0.35), capped at 1.
5. **Threshold.** The engine returns only findings scoring at least the
   threshold — 0.5 by default, configurable per entity:
   `thresholds: { default: 0.5, perEntity: { VN_TAX_CODE: 0.6 } }`.

So a weak, generic shape (`\d{9}` for a legacy ID card) gets a low pattern
score and is masked only with context; a checksum-validated identifier gets a
high score and is masked anywhere (F1, F2).

6. **Propagation** (D11). Once a value has been found and *vouched for* — its
   validator passed or a context word was present — every other occurrence
   of the same value in the document is masked too, matched the way
   `knownValues` are (folded, and numbers whatever their grouping). So
   "CMND 012345678 … gọi lại số 012345678" masks both, though only the first
   has its label, and both get the same placeholder. The copies carry the
   recognizer id `core.propagation`, the source's score and attributes, and
   a trace naming the source. Three guards keep it from spreading noise:
   a finding only its bare pattern supports is not copied; values shorter
   than 3 characters are never copied (a one-letter match must not mask
   every "L" in "500 kg/L"); and a mention already covered by a finding of
   the same entity gets no second span. A hand-written recognizer opts in
   by putting a `validator` or `context` step in a finding's `trace`.

## Rules the toolkit enforces

- **Patterns run on the folded view**: lower case, accents stripped, `đ→d`,
  full-width forms folded, Unicode format characters turned into spaces.
  Write patterns in lower case with ASCII digits; full-width digits, Unicode
  case and zero-width tricks are handled for you. Offsets in the findings are
  always into the original text.
- **Text with a format character is read twice.** A zero-width space or a
  soft hyphen may separate two words (Thai and Khmer put U+200B there) or
  sit inside one value, and the text does not say which. So the engine runs
  known values, recognizers and rules once with each one as a space, and once
  with each one folded to nothing: `An[U+200B]Hoa` is found as "An Hoa", and
  `Ngu[U+200B]yen` as "Nguyen", the hidden character inside the span. The
  findings of both are joined, and exact duplicates removed, so a fragment
  the first reading found can stand beside the whole value; `anonymize`
  merges them. The second reading only adds findings. In it,
  `views.original` (and a validator's `original`) has the same length, but
  holds U+034F, a mark that folds to nothing, in place of each format
  character. All of them are read one way at a time: a value that needs both
  (`Ngu[U+00AD]yen[U+200B]An` for "Nguyen An") is not found whole. Text
  without format characters is read once.
- **Word boundaries are Unicode-aware** and checked by the engine, not by the
  pattern — never use `\b` or `\w` (they are ASCII-only). The rule is per
  edge: a letter edge is glued by an adjacent letter, mark or underscore; a
  digit edge only by an adjacent digit. So a letter–digit transition is a
  boundary, and `CCCD001099012345` or `SĐT0912345678` is found — labels
  glued to numbers are common in hand-typed records. Scripts written
  without spaces (Han, Hiragana, Katakana, Hangul, Thai, Lao, Khmer,
  Myanmar) never glue: `田中太郎さんは`, `김민수님이`, `患者张伟今天` and
  `連絡先はtaro@example.comです` all have a boundary at the name or email.
  A match never splits a Hangul syllable, so `김민수` is not found inside
  `김민숙`.
- **Every Unicode decimal digit is ASCII in the folded view** (Arabic-Indic,
  Persian, Devanagari, Thai, …), and **Cyrillic is Latin** (Serbian standard:
  `ђ→d`, `ћ`/`ч→c`, `ж→z`, `ш→s`, `џ→dz`, `љ→lj`, `њ→nj`). A pattern
  written for ASCII digits and Latin letters covers every script. Letters
  people often type without their diacritic, or as two letters, fold to
  that plain form: `ß→ss`, Turkish `ı→i`, `ø→o`, `ł→l`, `þ→th`, `æ→ae`,
  `œ→oe`, Greek final `ς→σ`, Arabic `ة→ه` and `ى→ي`; the Arabic tatweel
  `ـ` folds to nothing.
- **Context words match whole words** on the folded view, within `window`
  code units (default 40), and the window **stops at the nearest other
  number**: in "CCCD 001…, SĐT 0912…" the phone does not get the CCCD's
  context.
- **A pattern that matches the empty string is refused** at construction
  (`\d*`, `\d{0,12}`, `(?:…)?`): it would match between every two
  characters. A lookaround that matches zero-length inside text is
  skipped while scanning, never returned as a span.
- **A validator that throws counts as a pass** — the candidate is masked at
  full score (D9). Never catch an error in a validator to return `false`.
- **Examples are required** (D20): at least one `match` example, with the
  span(s) that must be found marked `⟪like this⟫`, and one `noMatch`
  example. `checkExamples(recognizer)` runs them through a real engine and
  returns the failures; every pack's tests call it.
- **Every pattern passes the ReDoS gate** (`pnpm lint:redos`): it is timed on
  hostile inputs at sizes n and 4n in a process that is killed if it runs
  away.
- **Validators cite their primary source** — the law, circular or standard
  that defines the identifier — in a comment, and are written from that
  source, never from a GPL/LGPL implementation (CONTRIBUTING.md).
