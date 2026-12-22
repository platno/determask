/**
 * Ordered rule sets (D7): hotword, exclusion and adjustment rules that a
 * deployment declares in its config, applied to what the recognizers found.
 *
 * The semantics follow Google Cloud's Sensitive Data Protection reference
 * (concepts only, no code): `InspectionRuleSet` — "The rules are applied in
 * order" — and `LikelihoodAdjustment` — "Likelihood may never drop below
 * VERY_UNLIKELY or exceed VERY_LIKELY, so applying an adjustment of 1
 * followed by an adjustment of -1 when base likelihood is VERY_LIKELY will
 * result in a final likelihood of LIKELY."
 * https://docs.cloud.google.com/sensitive-data-protection/docs/reference/rest/v2/InspectConfig
 *
 * The five likelihoods sit evenly on the [0, 1] score: VERY_UNLIKELY 0,
 * UNLIKELY 0.25, POSSIBLE 0.5 (the default threshold), LIKELY 0.75,
 * VERY_LIKELY 1. A rule moves the score by whole levels, and the score is
 * clamped to [0, 1] after EVERY rule, not once at the end. So order matters:
 * from 1, "+1 then -1" gives 0.75, and "-1 then +1" gives 1.
 *
 * Sets apply in declared order, and so do the rules inside a set:
 *   - hotword: moves the score when one of its words is near the value.
 *     Proximity is D8's: whole words on the folded view, in a window that
 *     stops at the nearest other number. A raising word counts before or
 *     after the value. A lowering word counts only BEFORE it, and only when
 *     no context word already in the finding's trace (the recognizer's, or
 *     an earlier raising hotword's) is as near: the nearest label decides.
 *   - exclusion: drops a finding whose whole value is listed, compared
 *     folded. It is final: no later rule brings the finding back.
 *   - adjustment: always moves the score.
 *
 * Hotwords are literal words, not regexes: a user-supplied pattern may only
 * run on re2js, which is not in yet. Known values never reach the rules:
 * they are certain, and no rule may unmask one. A finding a rule drops is
 * still masked if the same value is found, and vouched for, elsewhere (D11).
 */
import { ConfigError } from "./errors.js";
import { foldValue, hasWordBoundaries } from "./fold.js";
import { DEFAULT_WINDOW } from "./pattern.js";
import type { FoldedView, RuleStep, Span, TextViews } from "./types.js";

/** One likelihood level on the [0, 1] score. Exact in binary, so steps never drift. */
export const LIKELIHOOD_LEVEL = 0.25;

export interface HotwordRule {
  type: "hotword";
  words: readonly string[];
  /** Likelihood levels to add (or, when negative, remove): a non-zero integer. */
  levels: number;
  /** How far from the value to look, in folded code units. Default 40. */
  window?: number;
}

export interface ExclusionRule {
  type: "exclusion";
  /** Values that are never this entity, e.g. the hospital's own hotline. */
  values: readonly string[];
}

export interface AdjustmentRule {
  type: "adjustment";
  /** Likelihood levels to add (or, when negative, remove): a non-zero integer. */
  levels: number;
}

export type Rule = HotwordRule | ExclusionRule | AdjustmentRule;

export interface RuleSet {
  /** The entities the rules apply to; a loaded recognizer must report each. */
  entities: readonly string[];
  /** Applied in this order, the score clamped after each. */
  rules: readonly Rule[];
}

/** The part of the engine config this module owns. */
export interface RuleSetsConfig {
  ruleSets?: readonly RuleSet[];
}

/** A rule ready to run: the finding after the rule, or undefined when it is excluded. */
type Step = (span: Span, views: TextViews) => Span | undefined;

const RULE_KEYS: Readonly<Record<Rule["type"], readonly string[]>> = {
  hotword: ["type", "words", "levels", "window"],
  exclusion: ["type", "values"],
  adjustment: ["type", "levels"],
};

/** An object holding only `keys`: a typo must not silently disable a rule (F13). */
function assertObject(value: unknown, keys: readonly string[], where: string): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ConfigError(`${where} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new ConfigError(`unknown config key: ${JSON.stringify(`${where}.${key}`)}`);
  }
}

function assertList(value: unknown, where: string): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length === 0) throw new ConfigError(`${where} must be a non-empty array`);
}

function foldList(value: unknown, where: string): string[] {
  assertList(value, where);
  return value.map((v) => {
    const folded = typeof v === "string" ? foldValue(v) : "";
    if (folded.length === 0) throw new ConfigError(`${where}: every entry must be a string with visible characters`);
    return folded;
  });
}

function assertLevels(value: unknown, where: string): asserts value is number {
  if (!Number.isInteger(value) || value === 0) throw new ConfigError(`${where} must be a non-zero integer`);
}

/** Move a finding by whole levels, clamp, and record the step. */
function move(span: Span, levels: number, rule: string, detail: string): Span {
  const score = Math.min(1, Math.max(0, span.score + levels * LIKELIHOOD_LEVEL));
  const step: RuleStep = { rule, detail, scoreBefore: span.score, scoreAfter: score };
  return { ...span, score, trace: [...span.trace, step] };
}

/** The first index whose offset is at least `offset`; offsets never decrease. O(log n). */
function firstAtLeast(offsets: readonly number[], offset: number): number {
  let lo = 0;
  let hi = offsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((offsets[mid] as number) < offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The folded text around a finding, each side cut at the nearest other number (D8). */
function around(view: FoldedView, span: Span, window: number): { before: [number, number]; after: [number, number] } {
  const { text, starts, ends } = view;
  const start = firstAtLeast(ends, span.start + 1);
  const end = firstAtLeast(starts, span.end);
  const isDigit = (i: number): boolean => /\d/u.test(text[i] as string);
  let from = start;
  while (from > 0 && start - from < window && !isDigit(from - 1)) from--;
  let to = end;
  while (to < text.length && to - end < window && !isDigit(to)) to++;
  return { before: [from, start], after: [end, to] };
}

/** The whole word among `words` that ends last in folded[from, to). Only that range is searched. */
function lastWord(
  folded: string,
  [from, to]: [number, number],
  words: readonly string[],
): { word: string; end: number } | undefined {
  const range = folded.slice(from, to);
  let best: { word: string; end: number } | undefined;
  for (const word of words) {
    for (let at = range.lastIndexOf(word); at !== -1; at = at === 0 ? -1 : range.lastIndexOf(word, at - 1)) {
      const end = from + at + word.length;
      if (!hasWordBoundaries(folded, from + at, end)) continue;
      if (best === undefined || end > best.end) best = { word, end };
      break;
    }
  }
  return best;
}

/** The context words that already vouched for a finding. */
const contextWords = (span: Span): string[] =>
  span.trace.flatMap((s) => (s.rule === "context" && s.detail !== undefined ? [foldValue(s.detail)] : [])).filter((w) => w !== "");

function hotword(words: readonly string[], levels: number, window: number): Step {
  return (span, { folded }) => {
    const { before, after } = around(folded, span, window);
    const label = lastWord(folded.text, before, words);
    if (levels > 0) {
      const hit = label ?? lastWord(folded.text, after, words);
      // Traced as "context", which it is: propagation (D11) then copies the
      // value to its unlabelled mentions, as for a recognizer's own context.
      return hit === undefined ? span : move(span, levels, "context", hit.word);
    }
    if (label === undefined) return span;
    const context = lastWord(folded.text, before, contextWords(span));
    return context !== undefined && context.end >= label.end ? span : move(span, levels, "hotword", label.word);
  };
}

function compileRule(rule: unknown, where: string): Step {
  const type = (rule as { type?: unknown } | null | undefined)?.type;
  if (type !== "hotword" && type !== "exclusion" && type !== "adjustment") {
    throw new ConfigError(`${where}.type must be "hotword", "exclusion" or "adjustment"`);
  }
  assertObject(rule, RULE_KEYS[type], where);
  if (type === "exclusion") {
    const values = new Set(foldList(rule["values"], `${where}.values`));
    return (span, { original }) => (values.has(foldValue(original.slice(span.start, span.end))) ? undefined : span);
  }
  const levels: unknown = rule["levels"];
  assertLevels(levels, `${where}.levels`);
  if (type === "adjustment") return (span) => move(span, levels, "adjustment", String(levels));
  const window = rule["window"] ?? DEFAULT_WINDOW;
  if (!Number.isInteger(window) || (window as number) < 1) {
    throw new ConfigError(`${where}.window must be a positive integer`);
  }
  return hotword(foldList(rule["words"], `${where}.words`), levels, window as number);
}

/**
 * Check and compile `config.ruleSets` once, at load. `reported` holds the
 * entities the loaded recognizers report: a rule set for any other entity
 * would silently do nothing, so it refuses to load (D14/D20).
 */
export function compileRuleSets(
  ruleSets: unknown,
  reported: ReadonlySet<string>,
): (findings: readonly Span[], views: TextViews) => Span[] {
  if (ruleSets === undefined) return (findings) => [...findings];
  if (!Array.isArray(ruleSets)) throw new ConfigError("config.ruleSets must be an array");
  const steps = new Map<string, Step[]>();
  ruleSets.forEach((set: unknown, i) => {
    const where = `config.ruleSets[${i}]`;
    assertObject(set, ["entities", "rules"], where);
    const { entities, rules } = set;
    assertList(entities, `${where}.entities`);
    assertList(rules, `${where}.rules`);
    const compiled = rules.map((rule, k) => compileRule(rule, `${where}.rules[${k}]`));
    for (const entity of new Set(entities as string[])) {
      if (!reported.has(entity)) {
        throw new ConfigError(
          `${where} names ${JSON.stringify(entity)}, which no loaded recognizer reports: load its pack, or remove it`,
        );
      }
      steps.set(entity, [...(steps.get(entity) ?? []), ...compiled]);
    }
  });

  return (findings, views) =>
    findings.flatMap((finding) => {
      let span: Span | undefined = finding;
      for (const step of steps.get(finding.entity) ?? []) {
        span = step(span, views);
        if (span === undefined) return [];
      }
      return [span];
    });
}
