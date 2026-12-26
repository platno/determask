/**
 * Folding (D4): build a matching view of the text with an offset map back
 * to the original string.
 *
 * Per code point of the ORIGINAL string:
 *   - Unicode format characters (Cf: zero-width chars, soft hyphen,
 *     LRM/RLM, BOM) become a space, which is right between two words; for
 *     one inside a value, the engine also reads `joinFormatChars(text)`;
 *   - lower-case, then NFKD (folds full-width forms), then combining
 *     marks are stripped;
 *   - đ/Đ are special-cased to "d" (no canonical decomposition), and so
 *     are the other letters people write without their diacritic or as
 *     two letters: ß→ss, Turkish ı→i, ø→o, ł→l, þ→th, æ→ae, œ→oe, Greek
 *     final ς→σ, Arabic taa marbuta ة→ه and alef maksura ى→ي; the Arabic
 *     tatweel (ـ, a stretching stroke) folds to nothing;
 *   - every dash (hyphen, en and em dash, minus sign …) becomes "-", so a
 *     number typed "0912–345–678" is grouped like "0912-345-678";
 *   - every Unicode decimal digit (Arabic-Indic, Persian, Devanagari, Thai,
 *     …) becomes its ASCII digit, so a number cannot dodge detection by
 *     script (Presidio #2378 is this bug);
 *   - Cyrillic is transliterated to Latin on the Serbian standard (ђ→d,
 *     ћ/ч→c, ж→z, ш→s, џ→dz, љ→lj, њ→nj …), so `Петар Петровић` and
 *     `Petar Petrović` fold to the same text and match each other;
 *   - whitespace runs collapse to a single space.
 *
 * Every folded code unit maps back to the original code point that
 * produced it, so matches on the folded view yield original offsets (D3).
 *
 * The "digits" view is the same text for numeric patterns: on top of the
 * above, each run of separators BETWEEN TWO DIGITS becomes one "-", which
 * maps back to the whole run. "(0912) 345.678" and "0912 - 345 - 678" both
 * read "0912-345-678", so a pattern needs one optional "-" per gap. The run
 * is not removed: that would glue "12 0912345678" into one longer number
 * and hide the phone.
 */
import type { FoldedView } from "./types.js";

const FORMAT_CHAR = /^\p{Cf}$/u;
const MARKS = /\p{M}+/gu;
const WHITESPACE = /^\s$/u;
const NON_ASCII_DIGIT = /(?![0-9])\p{Nd}/gu;

/**
 * Cyrillic → Latin, after lower-casing and stripping marks. Serbian is
 * exact and agrees with the Latin fold (č, ć → c; š → s; ž → z; đ → d;
 * dž → dz). Letters of other Cyrillic alphabets get a plain matching form;
 * й, ё, ї, ѓ, ќ, ў need no entry — their marks are already stripped.
 * ъ and ь fold to nothing.
 */
const CYRILLIC: Readonly<Record<string, string>> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", ђ: "d", е: "e", ж: "z", з: "z", и: "i", ј: "j",
  к: "k", л: "l", љ: "lj", м: "m", н: "n", њ: "nj", о: "o", п: "p", р: "r", с: "s", т: "t",
  ћ: "c", у: "u", ф: "f", х: "h", ц: "c", ч: "c", џ: "dz", ш: "s",
  ы: "y", э: "e", ю: "ju", я: "ja", щ: "sc", ъ: "", ь: "", є: "je", і: "i", ґ: "g", ѕ: "dz",
};
const CYRILLIC_LETTER = /[\u0400-\u04ff]/gu;

/** Letters with no decomposition that are matched by their plain form. */
const PLAIN: Readonly<Record<string, string>> = {
  ß: "ss", ı: "i", ø: "o", ł: "l", þ: "th", æ: "ae", œ: "oe", ς: "σ", ة: "ه", ى: "ي", ـ: "",
  "\u2010": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-", "\u2015": "-", "\u2212": "-",
  "\u2e3a": "-", "\u2e3b": "-",
};
// NFKD has already turned U+2011, U+FE58, U+FE63 and U+FF0D into one of these.
const PLAIN_LETTER = /[ßıøłþæœςةىـ\u2010\u2012-\u2015\u2212\u2e3a\u2e3b]/gu;

const digitValues = new Map<number, string>();

/**
 * The ASCII digit for a Unicode decimal digit. Unicode encodes every
 * decimal digit set as ten consecutive code points, 0 to 9, so the value
 * is the distance to the start of the run, mod 10 (adjacent sets keep the
 * count aligned).
 */
function asciiDigit(ch: string): string {
  const cp = ch.codePointAt(0) as number;
  let value = digitValues.get(cp);
  if (value === undefined) {
    let steps = 0;
    while (/\p{Nd}/u.test(String.fromCodePoint(cp - steps - 1))) steps++;
    value = String(steps % 10);
    digitValues.set(cp, value);
  }
  return value;
}

/** What a number may be grouped with (as for known values), between two digits. */
const DIGIT_SEPARATORS = /(?<=\d)[ .\-/()]+(?=\d)/gu;

/** Replace each match of `pattern` by the one code unit `unit` gives, which maps back to the whole match. */
function foldRuns(view: FoldedView, pattern: RegExp, unit: (run: RegExpExecArray) => string): FoldedView {
  let out = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let from = 0;
  const keepUntil = (to: number): void => {
    out += view.text.slice(from, to);
    for (let i = from; i < to; i++) {
      starts.push(view.starts[i] as number);
      ends.push(view.ends[i] as number);
    }
  };
  for (const run of view.text.matchAll(pattern)) {
    keepUntil(run.index);
    from = run.index + run[0].length;
    out += unit(run);
    starts.push(view.starts[run.index] as number);
    ends.push(view.ends[from - 1] as number);
  }
  keepUntil(view.text.length);
  return { text: out, starts, ends };
}

/**
 * The matching view of `original`: `"text"` (default) for words and names,
 * `"digits"` for numeric patterns, with number separators folded too.
 */
export function foldText(original: string, view: "text" | "digits" = "text"): FoldedView {
  let out = "";
  // Never read `out` while building it: out.endsWith() flattens V8's rope
  // string on every call, which made folding quadratic in the text length.
  let lastWasSpace = false;
  const starts: number[] = [];
  const ends: number[] = [];

  let i = 0;
  while (i < original.length) {
    const cp = original.codePointAt(i) as number;
    const cpLen = cp > 0xffff ? 2 : 1;
    const ch = original.slice(i, i + cpLen);

    let folded: string;
    if (FORMAT_CHAR.test(ch)) {
      folded = " ";
    } else {
      folded = ch
        .toLowerCase()
        .normalize("NFKD")
        .replace(MARKS, "")
        .replaceAll("đ", "d") // đ (from đ or lower-cased Đ)
        .replace(NON_ASCII_DIGIT, asciiDigit)
        .replace(CYRILLIC_LETTER, (c) => CYRILLIC[c] ?? c)
        .replace(PLAIN_LETTER, (c) => PLAIN[c] as string);
    }

    // Iterate UTF-16 units so `starts`/`ends` stay aligned with `out`
    // even when folding yields astral code points (e.g. Deseret letters).
    for (let k = 0; k < folded.length; k++) {
      const unit = folded[k] as string;
      if (WHITESPACE.test(unit)) {
        // Collapse whitespace runs to one space.
        if (lastWasSpace) continue;
        out += " ";
        lastWasSpace = true;
      } else {
        out += unit;
        lastWasSpace = false;
      }
      starts.push(i);
      ends.push(i + cpLen);
    }
    i += cpLen;
  }

  const folded = { text: out, starts, ends };
  return view === "digits" ? foldRuns(folded, DIGIT_SEPARATORS, () => "-") : folded;
}

const FORMAT_CHARS = /\p{Cf}/gu;
/** U+034F COMBINING GRAPHEME JOINER: one unit, invisible, and a mark, so it folds to nothing. */
const JOINER = "\u034f";

/**
 * `original` with every format character replaced, unit for unit, by a mark
 * that folds to nothing: "Ngu\u200byen" folds to "nguyen" instead of "ngu
 * yen". The length does not change, so offsets into the result are offsets
 * into `original`. Text without format characters is returned as it is.
 */
export function joinFormatChars(original: string): string {
  return original.replace(FORMAT_CHARS, (c) => JOINER.repeat(c.length));
}

/**
 * A JSON escape that ends in a letter or a digit. JSON inside a JSON string
 * doubles the backslashes, so a run of them counts as one. The lookbehind
 * lets a match start only where a run does, which keeps a long run linear.
 */
const JSON_ESCAPE = /(?<!\\)\\+(?:u([0-9a-fA-F]{4})|([bfnrt]))/gu;
const CONTROL: Readonly<Record<string, string>> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

/**
 * `original` with its JSON escapes decoded, each decoded unit mapping back to
 * the whole escape it stands for: `Nguy\u1ec5n` reads "Nguyễn", and the "n" of
 * a written `\n` no longer glues to the word after it. Undefined when the text
 * holds no such escape. `\"`, `\/` and `\\` are left: no letter ends them.
 */
export function decodeEscapes(original: string): FoldedView | undefined {
  if (original.search(JSON_ESCAPE) === -1) return undefined;
  const starts = Array.from({ length: original.length }, (_, i) => i);
  return foldRuns({ text: original, starts, ends: starts.map((i) => i + 1) }, JSON_ESCAPE, ([, hex, control]) =>
    hex !== undefined ? String.fromCharCode(parseInt(hex, 16)) : (CONTROL[control as string] as string),
  );
}

/** Fold a known value for matching: same folding, trimmed. */
export function foldValue(value: string): string {
  return foldText(value).text.trim();
}

/**
 * Unicode-aware boundary check (D5/F5) on the folded text: does [start,
 * end) stand on its own, or is it the middle of a longer token?
 *
 * The rule is per edge, by the class of the character at the edge:
 *   - a LETTER (or mark) edge is glued by an adjacent letter, mark or
 *     underscore — "Hoa" is not a match inside "Hoàng" or "hoa_x";
 *   - a DIGIT edge is glued only by an adjacent digit — "0912345678" is
 *     not a match inside "10912345678", but IS one in "SĐT0912345678";
 *   - any other edge (punctuation, symbol, space) is never glued.
 * A letter–digit transition is therefore a boundary: identifiers are
 * written glued to their labels ("CCCD001099012345", "MST0100109106"),
 * and treating that as one word would leak them.
 *
 * Two exceptions for scripts that do not separate words with spaces:
 *   - next to a Han, Hiragana, Katakana, Hangul, Thai, Lao, Khmer or
 *     Myanmar letter, a letter edge is never glued: "田中太郎さんは",
 *     "김민수님이", "患者张伟今天" and "Anna的" have no space to find, and
 *     requiring one leaked the name. Korean is spaced, but its particles
 *     and honorifics attach to the noun;
 *   - folding splits a Hangul syllable into jamo, and a match never ends
 *     or starts inside a syllable: "김민수" is not a match inside "김민숙".
 */
export function hasWordBoundaries(folded: string, start: number, end: number): boolean {
  const before = codePointBefore(folded, start);
  const after = codePointFrom(folded, end);
  const first = codePointFrom(folded, start);
  const last = codePointBefore(folded, end);
  if (before !== undefined && first !== undefined && glued(first, before, before, first)) return false;
  if (after !== undefined && last !== undefined && glued(last, after, last, after)) return false;
  return true;
}

const LETTER = /^[\p{L}\p{M}]$/u;
const NUMBER = /^\p{N}$/u;
const UNSPACED =
  /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]$/u;
const HANGUL = /^\p{scx=Hangul}$/u;
/** A Hangul vowel or final-consonant jamo: the inside of a decomposed syllable. */
const HANGUL_INSIDE = /^[ᅠ-ᇿힰ-퟿]$/u;

/**
 * Does `neighbour` continue the token whose edge character is `edge`?
 * `left` and `right` are the same two characters in text order.
 */
function glued(edge: string, neighbour: string, left: string, right: string): boolean {
  if (HANGUL_INSIDE.test(right) && HANGUL.test(left)) return true;
  if (LETTER.test(edge)) {
    if (UNSPACED.test(edge) || UNSPACED.test(neighbour)) return false;
    return LETTER.test(neighbour) || neighbour === "_";
  }
  if (NUMBER.test(edge)) return NUMBER.test(neighbour);
  return false;
}

/**
 * The whole code point ending at `i` — both halves of a surrogate pair, so
 * an astral letter (CJK Extension B, Deseret, …) next to a match is a
 * letter, not a lone surrogate that would read as a boundary.
 */
function codePointBefore(s: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const low = s.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = s.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return s.slice(i - 2, i);
  }
  return s.slice(i - 1, i);
}

/** The whole code point starting at `i`. */
function codePointFrom(s: string, i: number): string | undefined {
  if (i >= s.length) return undefined;
  return String.fromCodePoint(s.codePointAt(i) as number);
}
