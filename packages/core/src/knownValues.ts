/**
 * Known-values recognizer (D11): the patient's own record is the strongest
 * deterministic signal. Values are matched on the folded view — case,
 * diacritics (incl. đ→d), script (Cyrillic ↔ Latin) and whitespace runs
 * ignored — and every occurrence in the document is reported.
 *
 * A value that is a NUMBER (six or more digits, and nothing but digits and
 * separators) is matched regardless of how it is grouped: the record's
 * `0912345678` finds `0912 345 678`, `0912.345.678` and `0912-345-678` in
 * the text, and the other way round.
 *
 * The literature behind this: PhysioNet deid missed no patient names when
 * matching record values; see docs/ARCHITECTURE.md.
 *
 * All values are matched with one code-point Aho-Corasick automaton (D6),
 * so a long value list or a long document stays linear. A dictionary is
 * the same thing compiled once and run on many texts: `compileValues`.
 */
import { ahoCorasick } from "./ahoCorasick.js";
import { foldValue, hasWordBoundaries } from "./fold.js";
import type { FoldedView, KnownValues, Span, TextViews } from "./types.js";

export const KNOWN_VALUES_RECOGNIZER_ID = "core.known-values";

/** Characters a number may be grouped with. */
const SEPARATOR = /[ .\-/()]/u;
const NUMERIC_VALUE = /^[\d .\-/()+]+$/u;
const MIN_DIGITS = 6;

/** The folded text with separators removed, and where each kept unit came from. */
interface CompactView {
  text: string;
  /** at[i] = index in the folded text of compact unit i. */
  at: number[];
}

function compact(folded: string): CompactView {
  let text = "";
  const at: number[] = [];
  for (let i = 0; i < folded.length; i++) {
    const c = folded[i] as string;
    if (SEPARATOR.test(c)) continue;
    text += c;
    at.push(i);
  }
  return { text, at };
}

const DIGIT = /\d/u;

/**
 * A compact match is a whole number unless a digit sits right next to it
 * IN THE FOLDED TEXT — a digit that only became adjacent because a
 * separator was removed ("Giường 12 0912345678") is a boundary.
 */
function wholeNumber(view: CompactView, folded: string, from: number, to: number): boolean {
  const first = view.at[from] as number;
  const last = view.at[to - 1] as number;
  const before = first > 0 ? folded[first - 1] : undefined;
  const after = last + 1 < folded.length ? folded[last + 1] : undefined;
  return !(before !== undefined && DIGIT.test(before)) && !(after !== undefined && DIGIT.test(after));
}

function span(entity: string, start: number, end: number, detail: string): Span {
  return {
    entity,
    start,
    end,
    score: 1,
    recognizer: KNOWN_VALUES_RECOGNIZER_ID,
    trace: [{ rule: "known-value", detail }],
  };
}

/** Where a value was found, in original offsets, and how. */
export interface ValueMatch {
  /** Index of the value in the list passed in. */
  index: number;
  start: number;
  end: number;
  numeric: boolean;
}

/**
 * Where the match that ends at folded unit `to` ends in the original text.
 * Code points that fold to nothing (a combining accent, the tatweel, ь)
 * belong to the letter before them: "Hoa\u0300" is masked whole, not up to
 * its accent, which would survive in the output.
 */
function originalEnd({ starts, ends }: FoldedView, to: number, length: number): number {
  return Math.max(ends[to - 1] as number, starts[to] ?? length);
}

/**
 * Compile a list of values — a dictionary, or a record's known values —
 * into one automaton (D6). The result finds every occurrence of every
 * value in a text, folded and boundary-checked, numbers whatever their
 * grouping. The cost does not grow with the number of values times the
 * length of the text. Matches are ordered by value, then by position.
 */
export function compileValues(values: readonly string[]): (views: TextViews) => ValueMatch[] {
  const needles: { needle: string; index: number; numeric: boolean }[] = [];
  values.forEach((value, index) => {
    const folded = foldValue(value);
    if (folded.length === 0) return;
    const digits = folded.replace(/\D/gu, "");
    const numeric = NUMERIC_VALUE.test(folded) && digits.length >= MIN_DIGITS;
    needles.push({ needle: numeric ? digits : folded, index, numeric });
  });
  const occurrences = ahoCorasick(needles.map((n) => n.needle));
  const anyNumeric = needles.some((n) => n.numeric);

  return ({ original, folded: view }) => {
    const { text: folded, starts } = view;
    const found: ValueMatch[] = [];
    const add = (index: number, from: number, to: number, numeric: boolean): void => {
      found.push({ index, start: starts[from] as number, end: originalEnd(view, to, original.length), numeric });
    };
    for (const [id, from, to] of occurrences(folded)) {
      const { index, numeric } = needles[id] as { index: number; numeric: boolean };
      if (!numeric && hasWordBoundaries(folded, from, to)) add(index, from, to, false);
    }
    if (anyNumeric) {
      // Numbers are looked for again with the separators taken out.
      const digits = compact(folded);
      for (const [id, from, to] of occurrences(digits.text)) {
        const { index, numeric } = needles[id] as { index: number; numeric: boolean };
        if (!numeric || !wholeNumber(digits, folded, from, to)) continue;
        add(index, digits.at[from] as number, (digits.at[to - 1] as number) + 1, true);
      }
    }
    // One value never matches twice at the same start, so this order is total.
    return found.sort((a, b) => a.index - b.index || a.start - b.start);
  };
}

/** `compileValues` for a list that is used once. */
export function findValues(views: TextViews, values: readonly string[]): ValueMatch[] {
  return compileValues(values)(views);
}

export function matchKnownValues(views: TextViews, knownValues: KnownValues): Span[] {
  const owners: string[] = [];
  const values: string[] = [];
  for (const [entity, list] of Object.entries(knownValues)) {
    for (const value of list) {
      owners.push(entity);
      values.push(value);
    }
  }
  return findValues(views, values).map((m) => {
    const entity = owners[m.index] as string;
    return span(entity, m.start, m.end, `${m.numeric ? "number" : "folded"} match for ${entity}`);
  });
}
