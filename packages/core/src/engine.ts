/**
 * The engine: analyze → anonymize → restore.
 *
 * v0 slice: the known-values recognizer (D11), pluggable recognizers and
 * locale packs (D2/D15), the placeholder operator with document-scoped
 * consistency (D18), overlap resolution (D10, overlap.ts), ordered rule sets
 * (D7, rules.ts), and strict restore. The protected layer and the residual
 * check arrive in M2 — see ROADMAP.md.
 *
 * Fail-closed invariants enforced here (D14/D17/D18/D20):
 *   - unknown config keys, at any level, refuse to load;
 *   - entity ids must be SCREAMING_SNAKE, so every placeholder is one
 *     restore recognises — a lowercase id would yield a token strict
 *     restore silently skips;
 *   - input that already contains placeholder-shaped tokens is withheld
 *     (literal escaping lands in M3);
 *   - a recognizer that throws, or returns an out-of-range span, withholds
 *     the text — its error message is never propagated, because it may
 *     quote the input;
 *   - strict restore throws on any unknown placeholder.
 */
import { ConfigError, RestoreError, WithheldError } from "./errors.js";
import { foldText, joinFormatChars } from "./fold.js";
import { matchKnownValues } from "./knownValues.js";
import { compileOverlap, type OverlapConfig } from "./overlap.js";
import { propagate } from "./propagate.js";
import { compileRuleSets } from "./rules.js";
import type {
  AnalyzeContext,
  AnalyzeOptions,
  AnalyzeResult,
  AnonymizeOptions,
  AnonymizeResult,
  Engine,
  EngineConfig,
  EngineOptions,
  Recognizer,
  RestoreOptions,
  Span,
  TextViews,
} from "./types.js";

/** Placeholder shape: ⟦TYPE_n⟧. Opaque brackets survive MT tokenizers. */
const PLACEHOLDER = /⟦[A-Z][A-Z0-9_]*_\d+⟧/gu;

/** Entity ids (catalogue convention): SCREAMING_SNAKE. */
const ENTITY_ID = /^[A-Z][A-Z0-9_]*$/;

const KNOWN_CONFIG_KEYS = new Set(["configVersion", "name", "locales", "thresholds", "ruleSets", "onError"]);
const KNOWN_LOCALES_KEYS = new Set(["primary", "also"]);
const KNOWN_THRESHOLD_KEYS = new Set(["default", "perEntity"]);

/** The entity id every pack reports a phone number under. */
const PHONE_ENTITY = "PHONE_NUMBER";
/** A phone with fewer digits is copied only when something vouched for it. */
const MIN_PHONE_DIGITS = 6;

/** D7: a finding below this score is not returned, unless configured otherwise. */
export const DEFAULT_THRESHOLD = 0.5;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateConfig(config: EngineConfig): void {
  if (!isPlainObject(config)) {
    throw new ConfigError("config must be an object");
  }
  for (const key of Object.keys(config)) {
    if (!KNOWN_CONFIG_KEYS.has(key)) {
      // F13: silent defaults and typos are how privacy tools fail open.
      throw new ConfigError(`unknown config key: ${JSON.stringify(key)}`);
    }
  }
  if (config.configVersion !== 1) {
    throw new ConfigError(`unsupported configVersion: ${String(config.configVersion)}`);
  }
  if (config.name !== undefined && typeof config.name !== "string") {
    throw new ConfigError("config.name must be a string");
  }
  if (config.onError !== undefined && config.onError !== "withhold") {
    throw new ConfigError(`unknown onError mode: ${JSON.stringify(config.onError)}`);
  }
  if (config.locales !== undefined) {
    const locales: unknown = config.locales;
    if (!isPlainObject(locales)) {
      throw new ConfigError("config.locales must be an object");
    }
    for (const key of Object.keys(locales)) {
      if (!KNOWN_LOCALES_KEYS.has(key)) {
        throw new ConfigError(`unknown config key: ${JSON.stringify(`locales.${key}`)}`);
      }
    }
    if (typeof locales["primary"] !== "string" || locales["primary"].length === 0) {
      throw new ConfigError("config.locales.primary must be a non-empty string");
    }
    const also = locales["also"];
    if (also !== undefined && (!Array.isArray(also) || !also.every((l) => typeof l === "string"))) {
      throw new ConfigError("config.locales.also must be an array of strings");
    }
  }
  if (config.thresholds !== undefined) validateThresholds(config.thresholds);
}

const isScore = (v: unknown): boolean => typeof v === "number" && v >= 0 && v <= 1;

function validateThresholds(thresholds: unknown): void {
  if (!isPlainObject(thresholds)) throw new ConfigError("config.thresholds must be an object");
  for (const key of Object.keys(thresholds)) {
    if (!KNOWN_THRESHOLD_KEYS.has(key)) {
      throw new ConfigError(`unknown config key: ${JSON.stringify(`thresholds.${key}`)}`);
    }
  }
  if (thresholds["default"] !== undefined && !isScore(thresholds["default"])) {
    throw new ConfigError("config.thresholds.default must be a number in [0, 1]");
  }
  const perEntity = thresholds["perEntity"];
  if (perEntity !== undefined) {
    if (!isPlainObject(perEntity)) throw new ConfigError("config.thresholds.perEntity must be an object");
    for (const [entity, value] of Object.entries(perEntity)) {
      assertEntityId(entity, "config.thresholds.perEntity", ConfigError);
      if (!isScore(value)) {
        throw new ConfigError(`config.thresholds.perEntity.${entity} must be a number in [0, 1]`);
      }
    }
  }
}

/**
 * D10: same-type duplicates are removed in the analyzer — two patterns or
 * two recognizers reporting the same entity over the same range keep only
 * the highest-scoring span (the first one, on a tie).
 */
function dedupeSameType(findings: readonly Span[]): Span[] {
  const best = new Map<string, Span>();
  for (const span of findings) {
    const key = `${span.entity}\u0000${span.start}\u0000${span.end}`;
    const seen = best.get(key);
    if (seen === undefined || span.score > seen.score) best.set(key, span);
  }
  return [...best.values()];
}

function assertEntityId(entity: unknown, where: string, Err: typeof ConfigError): void {
  if (typeof entity !== "string" || !ENTITY_ID.test(entity)) {
    throw new Err(`${where}: entity id must be SCREAMING_SNAKE, got ${JSON.stringify(entity)}`);
  }
}

function collectRecognizers(options: EngineOptions): Recognizer[] {
  const all = [...(options.packs ?? []).flatMap((p) => p.recognizers), ...(options.recognizers ?? [])];
  const seen = new Set<string>();
  for (const r of all) {
    if (typeof r.id !== "string" || r.id.length === 0) {
      throw new ConfigError("recognizer id must be a non-empty string");
    }
    if (seen.has(r.id)) {
      throw new ConfigError(`duplicate recognizer id: ${JSON.stringify(r.id)}`);
    }
    seen.add(r.id);
    for (const e of r.entities) assertEntityId(e, `recognizer ${r.id}`, ConfigError);
    if (r.locales.length === 0) {
      throw new ConfigError(`recognizer ${r.id} declares no locales`);
    }
  }
  return all;
}

/** A BCP 47 tag compared case-insensitively and without its script: "sr-Latn-RS" → "sr-rs". */
const localeKey = (tag: string): string =>
  tag
    .toLowerCase()
    .split("-")
    .filter((part, i) => !(i > 0 && /^[a-z]{4}$/u.test(part)))
    .join("-");

/**
 * Is `r` made for `locale` — not merely locale-independent ("*")? A tag
 * matches exactly or by primary language ("vi" serves "vi-VN"), ignoring
 * case and script ("sr-RS" serves "sr-Latn-RS").
 */
function madeFor(r: Recognizer, locale: string): boolean {
  const key = localeKey(locale);
  const lang = key.split("-")[0];
  return r.locales.some((l) => l !== "*" && (localeKey(l) === key || localeKey(l) === lang));
}

/**
 * Which recognizers serve a locale (D15/F15): those made for it, plus the
 * locale-independent ones. With no locale known, EVERY recognizer runs: an
 * unknown locale must cost over-masking, never silently dropped recall.
 */
function servesLocale(r: Recognizer, locale: string | undefined): boolean {
  return locale === undefined || r.locales.includes("*") || madeFor(r, locale);
}

function isValidSpan(span: Span, length: number): boolean {
  return (
    Number.isInteger(span.start) &&
    Number.isInteger(span.end) &&
    span.start >= 0 &&
    span.end <= length &&
    span.start < span.end
  );
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * How a restored value is written into the text it goes back into. A value
 * restored raw into HTML or JSON is an injection: a name like
 * `</span><b>` would become markup (cf. flare-redact GHSA-4c5j-9f3p-p7mh).
 */
const ESCAPERS: Readonly<Record<string, (value: string) => string>> = {
  text: (value) => value,
  html: (value) => value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] as string),
  json: (value) => JSON.stringify(value).slice(1, -1),
};

const isHigh = (u: number): boolean => u >= 0xd800 && u <= 0xdbff;
const isLow = (u: number): boolean => u >= 0xdc00 && u <= 0xdfff;

/**
 * Widen a span that splits a surrogate pair to the whole code point.
 * Over-masking half a character is the safe direction; emitting a lone
 * surrogate (half an emoji, half a CJK Extension B ideograph) is not.
 */
function snapToCodePoints(span: Span, text: string): Span {
  let { start, end } = span;
  if (start > 0 && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1))) start--;
  if (end < text.length && isLow(text.charCodeAt(end)) && isHigh(text.charCodeAt(end - 1))) end++;
  return start === span.start && end === span.end ? span : { ...span, start, end };
}

/**
 * Fail closed on configuration that promises coverage nothing delivers
 * (D14/D20). A locale named in `config.locales` must be served by at least
 * one recognizer made for it — "*" recognizers do not count, or
 * `primary: "en-SG"` with only pack-core loaded would run without error and
 * pass every NRIC through. A per-entity threshold must name an entity some
 * loaded recognizer reports, or it guards nothing. (NVIDIA NeMo Guardrails
 * #2643 is this bug in another tool.)
 */
function assertDeclaredCoverage(config: EngineConfig, recognizers: readonly Recognizer[]): void {
  const declared = config.locales === undefined ? [] : [config.locales.primary, ...(config.locales.also ?? [])];
  for (const locale of declared) {
    if (!recognizers.some((r) => madeFor(r, locale))) {
      throw new ConfigError(
        `no loaded recognizer serves locale ${JSON.stringify(locale)}: load its pack, or remove it from config.locales`,
      );
    }
  }
  for (const entity of Object.keys(config.thresholds?.perEntity ?? {})) {
    if (!recognizers.some((r) => r.entities.includes(entity))) {
      throw new ConfigError(
        `config.thresholds.perEntity names ${entity}, which no loaded recognizer reports: load its pack, or remove the threshold`,
      );
    }
  }
}

/**
 * A copied number is matched from its first digit. Take in the "+" before it,
 * and the "(" its own ")" closes, so that a copy of "+65 9123 4567" or
 * "(028) 3812 4477" is the whole written number, under the same placeholder.
 */
function widenPhone(span: Span, text: string): Span {
  let { start } = span;
  const follows = (c: string): boolean => foldText(text.slice(Math.max(0, start - 1), start)).text === c;
  const value = foldText(text.slice(start, span.end)).text;
  const close = value.indexOf(")");
  const open = value.indexOf("(");
  if (follows("+")) start--;
  if (close !== -1 && (open === -1 || close < open) && follows("(")) start--;
  return { ...span, start };
}

/**
 * D11: the copies of what was found, over the whole document. `propagate`
 * copies a finding only when a validator or a context word vouched for it.
 * A phone has no checksum and is often masked on its shape alone, so here a
 * masked phone of six or more digits vouches for itself: an order, invoice,
 * account or tax word before another mention cannot leave it readable. A
 * number found only after such a word was never masked, so nothing is copied.
 */
export function copyMentions(views: TextViews, findings: readonly Span[]): Span[] {
  const sources = findings.map((f) => {
    if (f.entity !== PHONE_ENTITY) return f;
    const digits = foldText(views.original.slice(f.start, f.end)).text.replace(/\D/gu, "");
    // The step is read by `propagate` only; the finding itself keeps its trace.
    return digits.length < MIN_PHONE_DIGITS ? f : { ...f, trace: [...f.trace, { rule: "context", detail: "masked phone" }] };
  });
  return propagate(views, sources).map((c) => (c.entity === PHONE_ENTITY ? widenPhone(c, views.original) : c));
}

export function createEngine(config: EngineConfig & OverlapConfig, options: EngineOptions = {}): Engine {
  validateConfig(config);
  const recognizers = collectRecognizers(options);
  assertDeclaredCoverage(config, recognizers);
  const reported = new Set(recognizers.flatMap((r) => r.entities));
  const overlap = compileOverlap(config.ruleSets, reported);
  const applyRuleSets = compileRuleSets(overlap.ruleSets, reported);
  const defaultThreshold = config.thresholds?.default ?? DEFAULT_THRESHOLD;
  const perEntity = config.thresholds?.perEntity ?? {};
  const threshold = (entity: string): number =>
    Object.hasOwn(perEntity, entity) ? (perEntity[entity] as number) : defaultThreshold;

  function analyze(text: string, analyzeOptions: AnalyzeOptions = {}): AnalyzeResult {
    const requested = analyzeOptions.locale ?? config.locales?.primary;
    // A locale no loaded recognizer is made for is an unknown locale, and an
    // unknown locale runs every recognizer: "hr-HR" with only pack-sr loaded
    // must still find a JMBG, not silently run the generic recognizers alone.
    const locale = requested !== undefined && recognizers.some((r) => madeFor(r, requested)) ? requested : undefined;
    const { knownValues } = analyzeOptions;
    for (const entity of Object.keys(knownValues ?? {})) assertEntityId(entity, "knownValues", WithheldError);
    const ctx: AnalyzeContext = {
      locale: requested ?? "und",
      ...(knownValues !== undefined ? { knownValues } : {}),
      ...(analyzeOptions.documentId !== undefined ? { documentId: analyzeOptions.documentId } : {}),
    };

    /** What one reading of the text finds, at or above the thresholds. */
    const read = (views: TextViews): Span[] => {
      const detected: Span[] = [];
      for (const r of recognizers) {
        if (!servesLocale(r, locale)) continue;
        let spans: Span[];
        try {
          spans = r.analyze(views, ctx);
        } catch {
          // D14 + D17: fail closed, and never forward the recognizer's own
          // message — it may quote the text being masked.
          throw new WithheldError(`recognizer ${r.id} failed; withholding`);
        }
        for (const span of spans) {
          if (!isValidSpan(span, text.length)) {
            throw new WithheldError(`recognizer ${r.id} returned an invalid span; withholding`);
          }
          assertEntityId(span.entity, `recognizer ${r.id}`, WithheldError);
        }
        detected.push(...spans);
      }
      // D7: rules run on the best-supported duplicate — clamping can tie two
      // scores — and never on known values, which no rule may unmask.
      const known = knownValues !== undefined ? matchKnownValues(views, knownValues) : [];
      const findings = [...known, ...applyRuleSets(dedupeSameType(detected), views)];
      return dedupeSameType(findings).filter((f) => f.score >= threshold(f.entity));
    };

    const views: TextViews = { original: text, folded: foldText(text) };
    const kept = read(views);
    const found = [...kept, ...copyMentions(views, kept)];

    // D4: a format character (zero-width space, soft hyphen) separates two
    // words or sits inside one value, and nothing in the text says which. So
    // text that holds one is read a second time with it folded to nothing.
    // The second reading only adds findings: it cannot unmask anything.
    const joined = joinFormatChars(text);
    if (joined !== text) {
      const joinedViews: TextViews = { original: joined, folded: foldText(joined) };
      const more = read(joinedViews);
      for (const span of [...more, ...copyMentions(joinedViews, [...kept, ...more])]) {
        // A match takes in what folds to nothing after it. Leave out the format
        // characters there, so both readings report a value over one range.
        let end = span.end;
        while (end > span.start && joined[end - 1] !== text[end - 1]) end--;
        found.push(end > span.start ? { ...span, end } : span);
      }
    }

    const all = dedupeSameType(found);
    all.sort((a, b) => a.start - b.start || a.end - b.end);
    return { findings: all };
  }

  function anonymize(
    text: string,
    findings: readonly Span[],
    _options: AnonymizeOptions = {},
  ): AnonymizeResult {
    PLACEHOLDER.lastIndex = 0;
    if (PLACEHOLDER.test(text)) {
      throw new WithheldError(
        "input already contains placeholder-shaped tokens; withholding (literal escaping lands in M3)",
      );
    }
    for (const span of findings) {
      assertEntityId(span.entity, "span", WithheldError);
      if (!isValidSpan(span, text.length)) {
        throw new WithheldError(`invalid span offsets for entity ${span.entity}; withholding`);
      }
    }

    const resolved = overlap.resolve(findings.map((s) => snapToCodePoints(s, text))); // left to right
    const counters = new Map<string, number>();
    const byValue = new Map<string, string>(); // entity\0value -> placeholder (document scope)
    const map: Record<string, string> = {};
    const counts: Record<string, number> = {};

    // Number left to right, so the first mention is _1.
    const tokens = resolved.map((span) => {
      const value = text.slice(span.start, span.end);
      const valueKey = `${span.entity}\u0000${value}`;
      let token = byValue.get(valueKey);
      if (token === undefined) {
        const n = (counters.get(span.entity) ?? 0) + 1;
        counters.set(span.entity, n);
        token = `⟦${span.entity}_${n}⟧`;
        byValue.set(valueKey, token);
        map[token] = value;
      }
      counts[span.entity] = (counts[span.entity] ?? 0) + 1;
      return token;
    });

    // One pass over the text: slicing a rebuilt string once per span would be
    // quadratic in the text length.
    const parts: string[] = [];
    let at = 0;
    resolved.forEach((span, i) => {
      parts.push(text.slice(at, span.start), tokens[i] as string);
      at = span.end;
    });
    parts.push(text.slice(at));

    return { text: parts.join(""), map, report: { counts } };
  }

  function restore(
    text: string,
    map: Record<string, string>,
    restoreOptions: RestoreOptions = {},
  ): string {
    const strict = restoreOptions.strict ?? true;
    const format = restoreOptions.format ?? "text";
    const escape = ESCAPERS[format];
    if (escape === undefined) throw new RestoreError(`unknown restore format: ${JSON.stringify(format)}`);
    return text.replace(PLACEHOLDER, (token) => {
      if (!Object.hasOwn(map, token)) {
        if (strict) {
          throw new RestoreError(`placeholder not in map: ${token}`);
        }
        return token;
      }
      return escape(map[token] as string);
    });
  }

  return { analyze, anonymize, restore };
}
