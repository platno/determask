# What people ask of a PII redactor

Collected on 2026-12-22 to feed the next-steps ranking in
`docs/research/status.md` (not written yet at that date).

**How it was made.** 72 public threads were read: GitHub issues, Stack
Overflow and its sister sites, Hacker News, a model hub's discussions, and
product or community forums. Quotes are verbatim but short, with the place
and the year only. No thread is linked, named or attributed here.

**What it is not.** The threads were picked by searching for the themes
below, so the counts rank needs within this sample; they do not measure a
market. Many posts on Hacker News and the forums, and some issues, come from
people building a redactor of their own; those quotes are marked *(builder)*.
Reddit refused access, so nothing here comes from it. Support-desk
communities, Vietnamese threads and Malaysian threads were thin; the
sections say so.

**Status words.** *Today* means built and tested at `0.1.0-alpha.0`.
*Partly* means some of the ask is. A milestone name (M2, M3, …) refers to
`ROADMAP.md`.

## PII in LLM and agent prompts

The largest theme. People want to send the text, keep the values, and get
the values back in the answer.

- "I do not want email or contactAddress sent to a third-party LLM" (Stack
  Overflow, 2026)
- "you can't just ship user emails, SSNs, and health records to a
  third-party API" (Hacker News, 2026, *builder*)
- "Currently, I have to rely on the LangChain code and external tool like
  Presidio to anonymize sensitive information." (automation forum, 2025)
- "the result loses how many people are talked about and which reference is
  to whom" (GitHub issue, 2026)
- "so the client receives PERSON_3 instead of the real value: a hole in the
  answer" (GitHub issue, 2026)
- "the guardrail fails open exactly under load" (GitHub issue, 2026)
- "In a multi-turn or agentic conversation the message list grows between
  requests, so the same value is assigned a different index each time"
  (GitHub issue, 2026)

**Does determask answer it? Partly.**

- *Today:* numbered placeholders and strict restore
  (`packages/core/src/engine.ts`); one map across every message and
  tool-call argument with `maskJson` / `restoreJson`
  (`packages/core/src/json.ts`); restore of a streamed answer with
  `createStreamRestorer` (`packages/core/src/stream.ts`); a recognizer error
  withholds the text (claims R4 and D14 in
  `packages/core/test/claims.test.ts`).
- *M2 and later:* names nobody passed in as `knownValues`. The README says
  names are not detected yet.
- *M3:* noticing a placeholder the model altered. Today an unknown
  placeholder throws, but one that lost its brackets is passed through as
  ordinary text.
- *On no milestone:* numbering that holds across calls. Each `anonymize`
  call starts again at 1, so two calls can give two people the same
  placeholder. Masking PII in a model's *output* as it streams is not
  planned either: the stream helper only restores.

## Log redaction

- "I expect the PII to not be visible. Either not logged at all, or with
  "***" replacing the PII." (GitHub issue, 2022)
- "it is masking the time field of timestamp and is not masking some secrets
  like DB Connection string and DB password" (Stack Overflow, 2024)
- "UUIDs are universally standard, non-sensitive identifiers in logs,
  database records, and API responses." (GitHub issue, 2026)
- "One thing we are most certainly not going to do is send all the logs
  through an LLM in order to redact things." (GitHub issue, 2026)
- "my requirement was to mask only 30% of the email id" (Stack Overflow,
  2023)
- "Buy some software to redact all PII from logs b) don't put it in there in
  the first place" (Hacker News, 2023)

**Does determask answer it? Partly.**

- *Today:* emails, URLs, IP addresses, cards and IBANs
  (`packages/pack-core/README.md`), in text or in a log record with
  `maskJson`, plus a tested Sentry hook (`examples/sentry`). Bare numbers
  are not guessed to be PII (claim F2), and a bare UUID and an ISO timestamp
  came through unmasked when tried for this document.
- *M2 and M8, and the `domain-logs` pack:* a guarantee that UUIDs, trace ids
  and timestamps survive even when a recognizer matches them (claims R3 and
  D12). `ROADMAP.md` lists `domain-logs` without a milestone number.
- *M6:* partial masks such as `tes***@…`. The claims ledger puts `mask`
  under M6 (R14); the M6 row in `ROADMAP.md` does not name it.
- *On no milestone:* passwords, API keys, tokens and connection strings.

## Support tickets and transcripts

Few support-desk users turned up. Most of these voices are developers
wiring tickets into something else.

- "Tickets contain customer emails constantly." (GitHub issue, 2026,
  *builder*)
- "when you're working with customer emails, support tickets, or code with
  credentials — it's hard to avoid" (Hacker News, 2026, *builder*)
- "such as an order or tracking reference, as a card" (GitHub issue, 2026,
  on what a card check flags wrongly)
- "The result should make the unresolved value obvious without copying the
  original into an error message." (automation forum, 2026, *builder*)
- "the words that say what a number is are often in the previous speaker's
  turn" (GitHub issue, 2026)

**Does determask answer it? Partly.**

- *Today:* cards need a Luhn pass and a known issuer range, or a context
  word (`packages/pack-core/README.md`), so a random 16-digit order number
  is normally left alone. Order and invoice labels reject a look-alike ID
  (`packages/pack-vi/README.md`, `packages/pack-my/README.md`). The
  customer's own record goes in as `knownValues` (claim R1). Errors never
  quote the input (claim D17). A label in the previous turn counts when both
  turns are in one text and no other number stands between them.
- *`domain-support` pack:* a guarantee that order ids, amounts and SKUs
  survive. `ROADMAP.md` lists it without a milestone number.
- *On no milestone:* numbers spoken as words ("four five three nine").

## Machine translation

- "I have a requirement where I have to retain certain PII data (like email,
  mobile number, and geographic data)" (Stack Overflow, 2023)
- "in the translation result some of the notranslate tags have disappeared"
  (Stack Overflow, 2019)
- "causes the translation API to omit one of the words and to duplicate the
  non-translate tag" (Stack Overflow, 2018)
- "The token no longer matches, restoration fails" (GitHub issue, 2026)
- "It comes down to having the translation model/provider respect the
  placeholder you use" (translation forum, 2025)

**Does determask answer it? Mostly after M3.**

- *Today:* mask before translation, restore after it, and escape the
  restored values for HTML (claim R13).
- *M3:* the `<span translate="no">` wrapper and the check that every
  placeholder came back whole (claims R13 and R15). This is the exact
  failure the quotes describe.

## Clinical and health de-identification

- "clinicians waste time manually de-identifying patient histories before
  using it" (vendor forum, 2026, a rural GP)
- "The mode should detect and pseudonymize names, dates of birth, addresses,
  file numbers, hospital IDs" (vendor forum, 2026)
- "I've wandered through the documentation but no luck so far." (Stack
  Overflow, 2016, on a clinical de-identification tool)
- "PII/PHI should only ever be made available to the model within the
  context of a single conversation." (Hacker News, 2025)

**Does determask answer it? Partly, and not for free-text names.**

- *Today:* national and health-insurance numbers and phones from the locale
  packs, and the patient's own record as `knownValues`. Vitals and doses
  are untouched by the known-values layer (claim R3).
- *M2:* names, dates of birth and addresses in Vietnamese notes, and
  protected clinical values.
- *M4:* the US/HIPAA pack and its `hipaa-safe-harbor` preset.
- *M5:* published recall figures. The README is explicit that none exist.
- *M6:* date shifting. *M8:* protected clinical dictionaries.

## Country ID numbers

### Vietnam

No end user was found asking; both voices are people building tools.

- "has recognizers for many countries but none for Vietnam" (GitHub issue,
  2026, *builder*, on Presidio)
- "Vietnamese is a high-traffic language with no PII pack." (GitHub issue,
  2026, *builder*, on their own library)

**Does determask answer it? Today** for CCCD, CMND, MST, BHYT, BHXH and
phones (`packages/pack-vi/README.md`). Names, addresses, dates of birth,
passports, driving licences, plates and bank accounts are M2.

### Serbia

People ask how to check a JMBG, or worry about one that leaked. Nobody was
found asking to mask one in text.

- "Radio bi ručno, ali treba da proverim oko 40 brojeva." — "I'd do it by
  hand, but I have about 40 numbers to check." (Serbian forum, 2019)
- "is unique number of citizen in my country" (Stack Overflow, 2013, on the
  JMBG)
- "No Serbian (Latin/Cyrillic) pack exists." (GitHub issue, 2026, *builder*,
  on their own library)

**Does determask answer it? Today** for JMBG, PIB, LBO, bank accounts and
phones, in both scripts (`packages/pack-sr/README.md`). Serbian names,
addresses, identity cards and passports are listed there as not covered,
and no milestone names them.

### Singapore

- "I am aware the government sells a algorithm for $400 but maybe someone
  knows a cheaper way." (Stack Overflow, 2009)
- "validations for a subset of legitimate NRIC numbers will fail" (GitHub
  issue, 2024, on the newer M series)
- "almost any lookalike is reported at the same score as a real ID" (GitHub
  issue, 2026)

**Does determask answer it? Today**: S, T, F, G and M numbers, with 1.0 for
a matching check letter and 0.6 for one that does not match
(`packages/pack-sg/README.md`). Singapore names and addresses are not
covered, and no milestone names them.

### Malaysia

One direct request was found.

- "forms, payslips, insurance letters, customer service chats. Stock
  Presidio detects none of them." (GitHub issue, 2026)

**Does determask answer it? Today** for MyKad, phones and passports
(`packages/pack-my/README.md`). Names, addresses, postcodes and the income
tax number are not covered, and no milestone names them.

## Complaints about other redactors

**They flag what is not PII.**

- "the PERSON attribute is triggered on exceedingly non person like
  strings" (GitHub issue, 2021, on Presidio)
- "some overly eager regex is to blame, which doesn't make you super
  confident about using this for something sensitive" (Hacker News, 2019, on
  Presidio's demo)
- "I do not want to show Cat , or any other noun that is not a name, as a
  Name." (Stack Overflow, 2019, on scrubadub)

**They miss what is, above all outside English.**

- "It also misses many Indian names" (Stack Overflow, 2025, on Presidio)
- "I still see PII names in word doc after including this in the script"
  (GitHub issue, 2024, on scrubadub)
- "Not just worse, it seems to ignore other languages altogether." (model
  hub, 2026, on OpenAI's privacy filter)
- "How do you reliably know which 4% failed?" (Hacker News, 2026, on the
  same model)

**They are hard to steer, or slow.**

- "I want to filter out different names for every document." (Stack Overflow,
  2024, on Presidio)
- "accented words in the deny list are not being matched in the text" (Stack
  Overflow, 2024, on Presidio)
- "it's actually something that I don't want removed" (GitHub issue, 2023,
  on scrubadub)
- "it made connections slow" (Hacker News, 2026, *builder*, on Presidio)

**Does determask answer it? Partly.**

- *Today:* a different name list on every call is what `knownValues` is, and
  it matches without regard to accents or case (claims R1 and R9).
  Full-width and non-ASCII digits are folded before matching (claim R9).
  Overlapping findings are masked as one span (claims D10 and F6). Masking
  time stays linear in the text length (`pnpm lint:scale`).
- *M2:* names without a list, in Vietnamese. *M4:* English names. Until then
  determask misses names too, unless the caller passes them.
- *M2 and M8:* values a domain pack protects. A list of words the *caller*
  wants left alone is on no milestone.
- *M5:* measured recall, the answer to "which 4%".

## Most-requested missing features, ranked

Ranked by how many of the 72 threads ask for something determask does not do
today. One thread can count in several rows. Ties are ordered by how far the
gap can leak data.

| Rank | Missing feature | Threads | Where it stands |
|---|---|---|---|
| 1 | Names in free text without a supplied list, including non-English names | 15 | M2 Vietnamese, M4 English; Serbian, Singapore and Malaysian names on no milestone |
| 2 | Leaving chosen values alone: UUIDs, timestamps, product words, a caller's allow-list | 8 | M2 and M8 protected layer, `domain-logs`, `domain-support`; the caller's allow-list is on no milestone |
| 3 | Secrets: passwords, API keys, tokens, connection strings | 7 | On no milestone |
| 4 | Addresses and dates (of birth) | 7 | M2 for Vietnamese; M7 for the gazetteer |
| 5 | Noticing a placeholder that a model or translator altered or dropped | 6 | M3 |
| 6 | ID numbers of more countries (India, Brazil, the Philippines, wider Asia-Pacific) | 6 | M4 for the US; others can land any time after M1 as locale packs, none is named |
| 7 | A ready-made drop-in: a node, proxy or app setting instead of a library | 5 | On no milestone; only the Sentry example exists |
| 8 | The same placeholder for the same value across calls | 3 | On no milestone |
| 9 | Spoken numbers in call transcripts | 2 | On no milestone |
| 10 | Partial masks and repeatable encryption | 2 | M6 |
| 11 | Masking a model's output while it streams | 1 | On no milestone |

**What this suggests for the next-steps ranking.**

- Names (M2) and altered placeholders (M3) are already next on the roadmap,
  and the sample supports that order.
- Secrets are the most-requested gap that `ROADMAP.md` does not mention.
- Placeholders that repeat across calls have few votes but the sharpest
  edge: a chat application that merges the maps of two calls can restore the
  wrong person's value.
