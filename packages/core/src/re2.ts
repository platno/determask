/**
 * The regex engines behind `patternRecognizer` (D5, R11).
 *
 * A pattern the ReDoS gate checks (GATED_PATTERNS) runs on the native
 * engine. Every other pattern is user-supplied and runs on re2js, a
 * JavaScript port of RE2 that never backtracks: one search is linear in the
 * length of the text, whatever the pattern. The choice is made on the exact
 * regex source, so there is no flag to forget, and none to set wrongly.
 *
 * There is no fallback. A pattern re2js cannot run (lookahead,
 * backreference, a repeat count above 1000) is refused at load, never handed
 * to the backtracking engine.
 *
 * Patterns are written in JavaScript syntax with the meaning of the `u`
 * flag on both engines; RE2JS.translateRegExp carries over what RE2 writes
 * differently (`\s`, `.`, `\u{…}`, named groups). Syntax reference:
 * https://github.com/google/re2/wiki/Syntax
 *
 * Linear is a promise about ONE search. A pattern that looks far ahead and
 * then settles for a short match (`a*b|a` on a long run of "a") repeats that
 * look for every match, on any engine.
 */
import { RE2JS } from "re2js";
import { ConfigError } from "./errors.js";

/** A half-open [start, end) range, in UTF-16 code units of the searched text. */
export type Range = readonly [start: number, end: number];

export interface CompiledPattern {
  engine: "native" | "re2";
  /** Every non-overlapping, non-empty match, left to right. */
  findAll(text: string): Iterable<Range>;
  /** Does it match the empty string? */
  matchesEmpty: boolean;
}

/**
 * Every pattern of the packs in this repository, byte for byte: what
 * `pnpm lint:redos` times on hostile input. A test holds this list equal to
 * the packs' patterns. Add a pattern here in the change that adds it to a
 * pack; one that is missing is treated as user-supplied.
 */
export const GATED_PATTERNS: ReadonlySet<string> = new Set([
  // core.email:address
  "(?<![a-z0-9._%+'-])[a-z0-9._%+'-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}",
  // core.email:quoted
  "\"(?:[^\"\\\\\\r\\n]|\\\\.){1,64}\"@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}",
  // core.url:scheme
  "(?:https?|ftp)://[^\\s<>\"'`]*[^\\s<>\"'`.,;:!?)\\]}]",
  // core.url:www
  "www\\.[^\\s<>\"'`]*[^\\s<>\"'`.,;:!?)\\]}]",
  // core.ipv4:dotted
  "(?<![\\d.])\\d{1,3}(?:\\.\\d{1,3}){3}(?!\\.?\\d)",
  // core.ipv6:hex-groups
  "(?<![0-9a-f:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-f:])",
  // core.credit-card:contiguous
  "(?<!\\d)\\d{13,19}(?!\\d)",
  // core.credit-card:4-4-4-4
  "(?<!\\d)\\d{4}([ -])\\d{4}\\1\\d{4}\\1\\d{4}(?:\\1\\d{1,3})?(?!\\d)",
  // core.credit-card:4-6-5
  "(?<!\\d)\\d{4}([ -])\\d{6}\\1\\d{4,5}(?!\\d)",
  // core.iban:start
  "[a-z]{2}\\d{2}",
  // vi.personal-id:contiguous
  "(?<!\\d)0\\d{11}(?!\\d)",
  // vi.personal-id:grouped
  "(?<!\\d)0\\d{2}([ .])\\d{3}\\1\\d{3}\\1\\d{3}(?!\\d)",
  // vi.legacy-id-card:nine-digits, sr.pib:nine-digits
  "(?<!\\d)\\d{9}(?!\\d)",
  // vi.tax-code:mst
  "(?<!\\d)\\d{10}(?:-\\d{3})?(?!\\d)",
  // vi.health-insurance-card:bhyt
  "(?<![a-z0-9])[a-z]{2}[ .-]?[1-5][ .-]?\\d{2}[ .-]?\\d{10}(?!\\d)",
  // vi.social-insurance-number:ten-digits
  "(?<!\\d)\\d{10}(?!\\d)",
  // vi.phone:mobile
  "(?<![\\d+])(?:\\+84|0084|0)[ .-]?(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9\\d)(?:[ .-]?\\d){7}(?!\\d)",
  // vi.phone:landline
  "(?<![\\d+])(?:\\+84|0084|0)[ .-]?2\\d(?:[ .-]?\\d){8}(?!\\d)",
  // vi.phone:legacy-mobile
  "(?<![\\d+])(?:\\+84|0)1[2689](?:[ .-]?\\d){8}(?!\\d)",
  // sr.jmbg:thirteen-digits
  "(?<!\\d)\\d{13}(?!\\d)",
  // sr.bank-account:dashed
  "(?<![\\d-])\\d{3}-\\d{1,13}-\\d{2}(?![\\d-])",
  // sr.bank-account:contiguous
  "(?<!\\d)\\d{18}(?!\\d)",
  // sr.lbo:eleven-digits
  "(?<!\\d)\\d{11}(?!\\d)",
  // sr.phone:mobile
  "(?<![\\d+])(?:\\+381|00381|0)[ /.-]?6\\d(?:[ /.-]?\\d){6,7}(?!\\d)",
  // sr.phone:geographic
  "(?<![\\d+])(?:\\+381|00381|0)[ /.-]?[1-3]\\d(?:[ /.-]?\\d){6,7}(?!\\d)",
  // sg.nric-fin:nric
  "(?<![a-z0-9])[stfgm]\\d{7}[a-z](?![a-z0-9])",
  // sg.postal-code:six-digits
  "(?<!\\d)\\d{6}(?!\\d)",
  // sg.postal-code:s-form
  "(?<![a-z0-9])s\\(\\d{6}\\)",
  // sg.phone:international
  "(?<![\\d+])(?:\\+65|0065)[ -]?[3689]\\d{3}[ -]?\\d{4}(?!\\d)",
  // sg.phone:national
  "(?<![\\d+])[3689]\\d{3}[ -]?\\d{4}(?!\\d)",
  // sg.passport:passport
  "(?<![a-z0-9])[ek]\\d{7}[a-z](?![a-z0-9])",
  // my.nric:mykad
  "(?<![\\d+])\\d{6}(?: ?[\\-\\u2010-\\u2015\\u2212] ?| )?\\d{2}(?: ?[\\-\\u2010-\\u2015\\u2212] ?| )?\\d{4}(?!\\d)",
  // my.phone:international
  "(?<![\\d+])(?:\\+|00)60[ .\\-\\u2010-\\u2015\\u2212]?(?:1[ .\\-\\u2010-\\u2015\\u2212]?(?:[0-46-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){7,8}|5(?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){8})|(?:[3-79][ .\\-\\u2010-\\u2015\\u2212]?[2-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){6,7}|8[2-9][ .\\-\\u2010-\\u2015\\u2212]?[2-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){5}))(?!\\d)",
  // my.phone:mobile
  "(?<![\\d+])(?:60|0)[ .\\-\\u2010-\\u2015\\u2212]?1[ .\\-\\u2010-\\u2015\\u2212]?(?:[0-46-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){7,8}|5(?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){8})(?!\\d)",
  // my.phone:landline
  "(?<![\\d+])(?:60|0)[ .\\-\\u2010-\\u2015\\u2212]?(?:[3-79][ .\\-\\u2010-\\u2015\\u2212]?[2-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){6,7}|8[2-9][ .\\-\\u2010-\\u2015\\u2212]?[2-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){5})(?!\\d)",
  // my.phone:landline-brackets
  "(?<![\\d+])\\(0(?:[3-79]\\)[ .\\-\\u2010-\\u2015\\u2212]?[2-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){6,7}|8[2-9]\\)[ .\\-\\u2010-\\u2015\\u2212]?[2-9](?:[ .\\-\\u2010-\\u2015\\u2212]?\\d){5})(?!\\d)",
  // my.passport:passport
  "(?<![a-z0-9])[a-z]\\d{8}(?![a-z0-9])",
]);

function parse(regex: string): RegExp {
  try {
    return new RegExp(regex, "gu");
  } catch {
    throw new ConfigError("invalid regex");
  }
}

/** For patterns that passed the ReDoS gate only: this engine backtracks. */
export function nativePattern(regex: string): CompiledPattern {
  const re = parse(regex);
  return {
    engine: "native",
    *findAll(text) {
      for (const m of text.matchAll(re)) {
        if (m[0].length > 0) yield [m.index, m.index + m[0].length];
      }
    },
    matchesEmpty: "".search(re) === 0,
  };
}

const DIGIT_GUARD = "(?!\\d)";

/**
 * RE2 has no lookahead, but the usual digit guard at the very end of a
 * pattern needs none: match the next character too, and report group 1.
 * With an alternation the guard may belong to the last branch only, so such
 * a pattern is left as it is, and refused.
 */
function splitDigitGuard(regex: string): { body: string; guarded: boolean } {
  return regex.endsWith(DIGIT_GUARD) && !regex.includes("|")
    ? { body: regex.slice(0, -DIGIT_GUARD.length), guarded: true }
    : { body: regex, guarded: false };
}

export function linearPattern(regex: string): CompiledPattern {
  parse(regex); // JavaScript syntax first: RE2 reads `\A` or `[[:alpha:]]` its own way
  const { body, guarded } = splitDigitGuard(regex);
  let re: RE2JS;
  try {
    const source = RE2JS.translateRegExp(new RegExp(body, "u"));
    re = RE2JS.compile(guarded ? `(${source})(?:[^0-9]|$)` : source, RE2JS.LOOKBEHINDS);
  } catch {
    throw new ConfigError(
      "not supported by the linear-time engine user patterns run on (no lookahead or backreferences; see RE2 syntax)",
    );
  }
  const group = guarded ? 1 : 0;
  return {
    engine: "re2",
    *findAll(text) {
      const matcher = re.matcher(text);
      let at = 0;
      while (at <= text.length && matcher.find(at)) {
        const start = matcher.start(group);
        const end = matcher.end(group);
        if (end > start) {
          yield [start, end];
          at = end;
        } else {
          // Step over the whole code point: never search from inside a surrogate pair.
          at = end + ((text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1);
        }
      }
    },
    matchesEmpty: re.matcher("").find(),
  };
}

export const compilePattern = (regex: string): CompiledPattern =>
  GATED_PATTERNS.has(regex) ? nativePattern(regex) : linearPattern(regex);
