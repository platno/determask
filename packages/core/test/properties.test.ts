/**
 * Randomised properties of anonymize/restore, on a fixed seed so every run
 * is the same run. The oracle is independent of the engine's own overlap
 * code: it only knows which code units some span covered.
 */
import { describe, expect, it } from "vitest";
import { decodeEscapes, joinFormatChars } from "../src/fold.js";
import {
  createEngine,
  foldText,
  foldValue,
  hasWordBoundaries,
  matchKnownValues,
  patternRecognizer,
  type Span,
} from "../src/index.js";

/** mulberry32 — a tiny deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Letters, digits, marks, format chars, spaces, and two astral code points.
const ALPHABET = ["a", "Z", "Đ", "ễ", "0", "9", " ", ".", "́", "​", "😀", "𠀀"];
const ENTITIES = ["PERSON", "PHONE_NUMBER", "VN_PERSONAL_ID", "A"];
const PLACEHOLDER = /⟦[A-Z][A-Z0-9_]*_\d+⟧/gu;

const isHigh = (u: number) => u >= 0xd800 && u <= 0xdbff;
const isLow = (u: number) => u >= 0xdc00 && u <= 0xdfff;

function randomCase(rand: () => number): { text: string; spans: Span[] } {
  const cps = 1 + Math.floor(rand() * 30);
  let text = "";
  for (let i = 0; i < cps; i++) text += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  const spans: Span[] = [];
  const n = 2 + Math.floor(rand() * 5);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(rand() * text.length);
    const b = Math.floor(rand() * text.length);
    const start = Math.min(a, b);
    const end = Math.max(a, b) + 1; // non-empty, may split a surrogate pair on purpose
    spans.push({
      entity: ENTITIES[Math.floor(rand() * ENTITIES.length)] as string,
      start,
      end: Math.min(end, text.length),
      score: Math.round(rand() * 4) / 4,
      recognizer: "prop",
      trace: [],
    });
  }
  return { text, spans: spans.filter((s) => s.start < s.end) };
}

/** Which code units are covered, widened to whole code points like the engine promises. */
function covered(text: string, spans: readonly Span[]): boolean[] {
  const c = new Array<boolean>(text.length).fill(false);
  for (const s of spans) for (let i = s.start; i < s.end; i++) c[i] = true;
  for (let i = 0; i < text.length - 1; i++) {
    if (isHigh(text.charCodeAt(i)) && isLow(text.charCodeAt(i + 1)) && (c[i] || c[i + 1])) {
      c[i] = c[i + 1] = true;
    }
  }
  return c;
}

const engine = createEngine({ configVersion: 1 });
const CASES = 20_000;
// Thousands of cases take seconds of CPU, and more when other test files
// (ones that start a browser, say) run beside them: the 5 s default is too short.
const TIMEOUT = { timeout: 30_000 };

describe(`anonymize/restore properties (${CASES} seeded random cases)`, TIMEOUT, () => {
  it("never leaves a covered code unit in clear, and changes nothing else", () => {
    const rand = prng(0xdec0de);
    for (let k = 0; k < CASES; k++) {
      const { text, spans } = randomCase(rand);
      const masked = engine.anonymize(text, spans).text;
      const c = covered(text, spans);
      const uncovered = Array.from({ length: text.length }, (_, i) => (c[i] ? "" : text[i])).join("");
      expect(masked.replace(PLACEHOLDER, ""), `case ${k}: ${JSON.stringify({ text, spans })}`).toBe(uncovered);
    }
  });

  it("restore(anonymize(x)) === x, exactly", () => {
    const rand = prng(0x5eed);
    for (let k = 0; k < CASES; k++) {
      const { text, spans } = randomCase(rand);
      const { text: masked, map } = engine.anonymize(text, spans);
      expect(engine.restore(masked, map), `case ${k}`).toBe(text);
    }
  });

  it("never emits a lone surrogate", () => {
    const rand = prng(0xa57a1);
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    for (let k = 0; k < CASES; k++) {
      const { text, spans } = randomCase(rand);
      expect(engine.anonymize(text, spans).text, `case ${k}`).not.toMatch(lone);
    }
  });

  it("is deterministic: the same spans in any order give the same output", () => {
    const rand = prng(0x0de7);
    for (let k = 0; k < 2_000; k++) {
      const { text, spans } = randomCase(rand);
      const reversed = engine.anonymize(text, [...spans].reverse());
      expect(reversed, `case ${k}`).toEqual(engine.anonymize(text, spans));
    }
  });
});

describe("known values: one-pass matching equals a search per value (D6, D11)", TIMEOUT, () => {
  // The reference is the per-value indexOf search the automaton replaced.
  function reference(text: string, values: Record<string, string[]>): string[] {
    const { text: folded, starts, ends } = foldText(text);
    const out: string[] = [];
    for (const [entity, list] of Object.entries(values)) {
      for (const value of list) {
        const needle = foldValue(value);
        if (needle.length === 0) continue; // no digits in this alphabet, so never the number path
        for (let at = folded.indexOf(needle); at !== -1; at = folded.indexOf(needle, at + 1)) {
          if (!hasWordBoundaries(folded, at, at + needle.length)) continue;
          out.push(`${entity}@${starts[at]}-${ends[at + needle.length - 1]}`);
        }
      }
    }
    return out;
  }

  it("finds the same spans, in the same order, over 5,000 seeded cases", () => {
    // A small alphabet makes values overlap and share prefixes and suffixes,
    // which is where an automaton's fail links go wrong.
    const letters = ["a", "b", "A", "á", " ", "đ", "Đ", "-"];
    const rand = prng(0xd6);
    for (let run = 0; run < 5_000; run++) {
      const word = (max: number) =>
        Array.from({ length: 1 + Math.floor(rand() * max) }, () => letters[Math.floor(rand() * letters.length)]).join("");
      const text = word(40);
      const values: Record<string, string[]> = {
        PERSON: Array.from({ length: 1 + Math.floor(rand() * 4) }, () => word(5)),
        PLACE: Array.from({ length: Math.floor(rand() * 3) }, () => word(4)),
      };
      const got = matchKnownValues({ original: text, folded: foldText(text) }, values).map(
        (s) => `${s.entity}@${s.start}-${s.end}`,
      );
      expect(got, JSON.stringify({ text, values })).toEqual(reference(text, values));
    }
  });
});

describe("folded views: offsets round-trip (D3, D4)", TIMEOUT, () => {
  const SEPARATORS = [" ", ".", "-", "/", "(", ")", "–", "\u00a0", "\u200b", "\t"];
  // One- and many-unit folds, digits of other scripts (one astral), and things that fold to nothing.
  const letters = [...ALPHABET, ...SEPARATORS, "1", "٣", "７", "𞥙", "ß", "ﬁ", "Љ", "ъ", "ـ", "…", "⑴", "+", "\ud800"];
  const pick = (rand: () => number, from: readonly string[], count: number) =>
    Array.from({ length: count }, () => from[Math.floor(rand() * from.length)]).join("");

  for (const view of ["text", "digits"] as const) {
    it(`${view}: every unit maps to whole code points, in order, and any digit-to-digit slice refolds to itself`, () => {
      const rand = prng(0xf01d);
      let slices = 0;
      for (let k = 0; k < CASES; k++) {
        const original = pick(rand, letters, 1 + Math.floor(rand() * 30));
        const { text, starts, ends } = foldText(original, view);
        const label = `case ${k}: ${JSON.stringify(original)}`;
        expect([starts.length, ends.length], label).toEqual([text.length, text.length]);
        const edges = new Set([0]);
        let edge = 0;
        for (const cp of original) edges.add((edge += cp.length));
        const at: number[] = [];
        for (let i = 0; i < text.length; i++) {
          const [s, e] = [starts[i] as number, ends[i] as number];
          const ordered = i === 0 || (s >= (starts[i - 1] as number) && e >= (ends[i - 1] as number));
          expect(s < e && edges.has(s) && edges.has(e) && ordered, label).toBe(true);
          // A digit that is a code point of its own ("⑴" folds to three units).
          if (/\d/u.test(text[i] as string) && /^\p{Nd}$/u.test(original.slice(s, e))) at.push(i);
        }
        if (at.length === 0) continue;
        const [a, b] = [at[Math.floor(rand() * at.length)] as number, at[Math.floor(rand() * at.length)] as number];
        const [from, to] = [Math.min(a, b), Math.max(a, b)];
        expect(foldText(original.slice(starts[from], ends[to]), view).text, label).toBe(text.slice(from, to + 1));
        slices++;
      }
      expect(slices).toBeGreaterThan(CASES / 2);
    });
  }

  it("with format characters joined, folds as if they were not there, at offsets into the original", () => {
    const rand = prng(0x200b);
    const format = ["\u200b", "\u00ad", "\u{e0001}"];
    // No lone surrogate: removing what stands between two would make a new letter.
    const from = [...letters.filter((l) => l !== "\ud800"), ...format, ...format];
    for (let k = 0; k < CASES; k++) {
      const original = pick(rand, from, 1 + Math.floor(rand() * 30));
      const label = `case ${k}: ${JSON.stringify(original)}`;
      const joined = joinFormatChars(original);
      const { text, starts, ends } = foldText(joined);
      expect(joined.length, label).toBe(original.length);
      expect(text, label).toBe(foldText(original.replace(/\p{Cf}/gu, "")).text);
      const at = new Map<number, number>();
      let edge = 0;
      for (const cp of original) at.set(edge, (edge += cp.length));
      expect(starts.every((s, i) => at.get(s) === ends[i]), label).toBe(true);
    }
  });

  it("a numeric pattern on the digits view finds a phone at its original offsets, however it is grouped", () => {
    const phone = patternRecognizer({
      id: "prop.phone",
      entity: "PHONE_NUMBER",
      locales: ["*"],
      patterns: [{ name: "phone", regex: "(?<!\\d)0\\d{3}-?\\d{3}-?\\d{3}(?!\\d)", score: 1 }],
      examples: { match: ["⟪0912-345-678⟫"], noMatch: ["0912"] },
    });
    const rand = prng(0x0912);
    for (let k = 0; k < CASES; k++) {
      const gap = () => pick(rand, SEPARATORS, Math.floor(rand() * 4));
      const number = `0912${gap()}345${gap()}678`;
      // At most 8 random code points a side: too few digits to be a phone themselves.
      const before = `${pick(rand, letters, Math.floor(rand() * 9))}x`;
      const original = `${before}${number}x${pick(rand, letters, Math.floor(rand() * 9))}`;
      const spans = phone.analyze({ original, folded: foldText(original, "digits") }, { locale: "und" });
      expect(spans.map((s) => [s.start, s.end]), `case ${k}: ${JSON.stringify(original)}`).toEqual([
        [before.length, before.length + number.length],
      ]);
    }
  });
});

describe("format characters inside a value (D4, D14)", TIMEOUT, () => {
  const email = patternRecognizer({
    id: "prop.email",
    entity: "EMAIL_ADDRESS",
    locales: ["*"],
    patterns: [{ name: "email", regex: "[a-z0-9.]{1,64}@[a-z0-9]{1,63}\\.[a-z]{2,63}", score: 1 }],
    examples: { match: ["⟪a@example.com⟫"], noMatch: ["a@b"] },
  });
  const cccd = patternRecognizer({
    id: "prop.cccd",
    entity: "VN_PERSONAL_ID",
    locales: ["*"],
    patterns: [{ name: "cccd", regex: "(?<!\\d)0\\d{11}(?!\\d)", score: 1 }],
    examples: { match: ["⟪001099012345⟫"], noMatch: ["0010"] },
  });
  const knownValues = { PERSON: ["Nguyễn"] };
  const values = [["PERSON", "Nguyễn"], ["EMAIL_ADDRESS", "jane.doe@example.com"], ["VN_PERSONAL_ID", "001099012345"]] as const;
  const both = createEngine({ configVersion: 1 }, { recognizers: [email, cccd] });

  it("finds the value whole wherever they stand, and keeps every finding of the plain reading", () => {
    const rand = prng(0xad);
    for (let k = 0; k < 5_000; k++) {
      const some = (from: readonly string[], max: number) =>
        Array.from({ length: Math.floor(rand() * (max + 1)) }, () => from[Math.floor(rand() * from.length)]).join("");
      const [entity, plain] = values[k % values.length] as (typeof values)[number];
      const [first, ...rest] = [...plain];
      const value = [first, ...rest.map((ch) => (rand() < 0.3 ? some(["\u200b", "\u00ad", "\u{e0001}"], 2) : "") + ch)].join("");
      const noise = [...ALPHABET, "\u00ad", "Nguyễn", "001099012345", "a@b.co"];
      const text = `${some(noise, 8)}, ${value}, ${some(noise, 8)}`;
      const start = text.indexOf(`, ${value}, `) + 2;
      const label = `case ${k}: ${JSON.stringify(text)}`;

      const found = new Set(both.analyze(text, { knownValues }).findings.map((f) => `${f.entity}@${f.start}-${f.end}`));
      expect(found, label).toContain(`${entity}@${start}-${start + value.length}`);
      const views = { original: text, folded: foldText(text) };
      const ctx = { locale: "und" };
      for (const f of [...matchKnownValues(views, knownValues), ...email.analyze(views, ctx), ...cccd.analyze(views, ctx)]) {
        expect(found, label).toContain(`${f.entity}@${f.start}-${f.end}`);
      }
    }
  });
});

describe("values written with JSON escapes (D4, D14)", TIMEOUT, () => {
  const cccd = patternRecognizer({
    id: "prop.cccd",
    entity: "VN_PERSONAL_ID",
    locales: ["*"],
    patterns: [{ name: "cccd", regex: "(?<!\\d)0\\d{11}(?!\\d)", score: 1 }],
    examples: { match: ["⟪001099012345⟫"], noMatch: ["0010"] },
  });
  const knownValues = { PERSON: ["Nguyễn", "Hoa Tran"] };
  const engine = createEngine({ configVersion: 1 }, { recognizers: [cccd] });
  const find = (text: string) => engine.analyze(text, { knownValues }).findings;
  const SHORT: Record<string, string> = { "\n": "\\n", "\t": "\\t" };

  it("finds in the escaped text all that is found in the plain one and in its own plain reading", () => {
    const rand = prng(0x1ec5);
    const from = [...ALPHABET, "\n", "\t", "Nguyễn", "Hoa Tran", "001099012345"];
    let across = 0;
    for (let k = 0; k < 5_000; k++) {
      let plain = "";
      for (let i = 1 + Math.floor(rand() * 12); i > 0; i--) plain += from[Math.floor(rand() * from.length)];
      // Write each unit raw or escaped; at[i] is where unit i starts in the escaped text.
      let text = "";
      const at: number[] = [];
      for (const unit of plain.split("")) {
        at.push(text.length);
        const hex = `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`;
        text += rand() < 0.3 || isHigh(unit.charCodeAt(0)) || isLow(unit.charCodeAt(0)) ? hex : (SHORT[unit] ?? unit);
      }
      at.push(text.length);
      const label = `case ${k}: ${JSON.stringify(text)}`;
      expect(decodeEscapes(text)?.text ?? text, label).toBe(plain);

      const findings = find(text);
      const found = new Set(findings.map((f) => `${f.entity}@${f.start}-${f.end}`));
      for (const f of find(plain)) {
        expect(found, label).toContain(`${f.entity}@${at[f.start]}-${at[f.end]}`);
        if ((at[f.end] as number) - (at[f.start] as number) > f.end - f.start) across++;
      }
      const views = { original: text, folded: foldText(text) };
      for (const f of [...matchKnownValues(views, knownValues), ...cccd.analyze(views, { locale: "und" })]) {
        expect(found, label).toContain(`${f.entity}@${f.start}-${f.end}`);
      }
      const { text: masked, map } = engine.anonymize(text, findings);
      expect(engine.restore(masked, map), label).toBe(text);
    }
    expect(across).toBeGreaterThan(1_000);
  });
});
