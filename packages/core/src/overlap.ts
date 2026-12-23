/**
 * Overlap resolution (D10): what becomes of findings that cover the same
 * characters. The anonymizer needs disjoint spans, one placeholder each.
 *
 * Findings that overlap, directly or through a chain of others, form one
 * region. A rule set picks the strategy for its entities:
 *
 *   ruleSets: [{ entities: ["URL", "PHONE_NUMBER", "PERSON"], overlap: "trim" }]
 *
 * A set decides a region only when it names EVERY entity found in it; the
 * first such set wins, and any other region is resolved as `union`. A set
 * with an `overlap` may leave out `rules`.
 *
 * The example, for each strategy: in
 *
 *   see https://example.com/0912345678/An Nguyen now
 *
 * URL (score 0.6) is `https://example.com/0912345678/An`, PHONE_NUMBER (0.9)
 * is nested in it, and PERSON (0.7), `An Nguyen`, overlaps its end.
 *
 *   - "union" (default): the region is one span, labelled by the winner:
 *     the highest score, then the longest, then the earliest, then the
 *     entity id.
 *       see ⟦PHONE_NUMBER_1⟧ now
 *   - "merge-contained": a finding inside another is absorbed by it,
 *     whatever the scores. Findings that only cross stay separate, and the
 *     winner takes the characters they share.
 *       see ⟦URL_1⟧⟦PERSON_1⟧ now
 *       URL_1 = `https://example.com/0912345678/`, PERSON_1 = `An Nguyen`
 *   - "trim": the winner keeps its whole range, and every other finding is
 *     trimmed to what is left of it — in two pieces when the winner is inside.
 *       see ⟦URL_1⟧⟦PHONE_NUMBER_1⟧⟦URL_2⟧⟦PERSON_1⟧ now
 *       URL_1 = `https://example.com/`, URL_2 = `/`, PERSON_1 = `An Nguyen`
 *   - "ordered": as "trim", but the order of the set's `entities` picks the
 *     winner; the score only decides between findings of one entity.
 *       see ⟦URL_1⟧⟦PERSON_1⟧ now
 *       URL_1 = `https://example.com/0912345678/An`, PERSON_1 = ` Nguyen`
 *
 * A strategy chooses labels and boundaries, never what is masked: under all
 * four, every character some finding covered is masked (F6, fail closed).
 */
import { ConfigError } from "./errors.js";
import type { Rule, RuleSet } from "./rules.js";
import type { Span } from "./types.js";

const STRATEGIES = ["union", "merge-contained", "trim", "ordered"] as const;

export type OverlapStrategy = (typeof STRATEGIES)[number];

/** A rule set (D7) that may also choose how its entities' overlaps resolve. */
export type OverlapRuleSet =
  | (RuleSet & { overlap?: OverlapStrategy })
  | { entities: readonly string[]; overlap: OverlapStrategy; rules?: readonly Rule[] };

export interface OverlapConfig {
  ruleSets?: readonly OverlapRuleSet[];
}

/** A set's strategy, with the position of each entity in its declared order. */
interface Choice {
  strategy: OverlapStrategy;
  rank: ReadonlyMap<string, number>;
}

type Compare = (a: Span, b: Span) => number;

/** Deterministic tie-break (D10): score, then length, then start, then entity. */
const compareSpans: Compare = (a, b) => {
  if (a.score !== b.score) return b.score - a.score;
  const lenA = a.end - a.start;
  const lenB = b.end - b.start;
  if (lenA !== lenB) return lenB - lenA;
  if (a.start !== b.start) return a.start - b.start;
  return a.entity < b.entity ? -1 : a.entity > b.entity ? 1 : 0;
};

/** One span over the whole region, labelled by the winner. */
function union(members: readonly Span[], end: number): Span[] {
  const winner = [...members].sort(compareSpans)[0] as Span;
  return [{ ...winner, start: (members[0] as Span).start, end }];
}

/** Drop every finding that lies inside another. `members` are in position order. */
function outermost(members: readonly Span[]): Span[] {
  let end = 0;
  return members.filter((span) => {
    if (span.end <= end) return false;
    end = span.end;
    return true;
  });
}

/**
 * Each span, in `precedence` order, claims the characters no earlier one
 * took. Skipping over claimed stretches keeps this O(m log m) for m spans.
 */
function claim(spans: readonly Span[], precedence: Compare): Span[] {
  const edges = [...new Set(spans.flatMap((s) => [s.start, s.end]))].sort((a, b) => a - b);
  const indexOf = new Map(edges.map((edge, i) => [edge, i]));
  const owners: Span[] = []; // owners[i] holds edges[i] to edges[i + 1]
  const next = edges.map((_, i) => i); // next[i] === i: stretch i is free
  const free = (i: number): number => {
    while (next[i] !== i) i = next[i] = next[next[i] as number] as number;
    return i;
  };
  for (const span of [...spans].sort(precedence)) {
    const to = indexOf.get(span.end) as number;
    for (let i = free(indexOf.get(span.start) as number); i < to; i = free(i)) {
      owners[i] = span;
      next[i] = i + 1;
    }
  }

  const pieces: Span[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const owner = owners[i] as Span; // a region has no gaps, so each stretch is owned
    const end = edges[i + 1] as number;
    if (i > 0 && owners[i - 1] === owner) (pieces[pieces.length - 1] as Span).end = end;
    else pieces.push({ ...owner, start: edges[i] as number, end });
  }
  return pieces;
}

function resolveRegion(members: readonly Span[], end: number, choice: Choice | undefined): Span[] {
  if (choice === undefined || choice.strategy === "union") return union(members, end);
  if (choice.strategy === "merge-contained") return claim(outermost(members), compareSpans);
  if (choice.strategy === "trim") return claim(members, compareSpans);
  const rank = (span: Span): number => choice.rank.get(span.entity) as number;
  return claim(members, (a, b) => rank(a) - rank(b) || compareSpans(a, b));
}

/** Disjoint spans, left to right, covering exactly what `findings` cover. */
function resolveOverlaps(findings: readonly Span[], choices: readonly Choice[]): Span[] {
  const byPosition = [...findings].sort((a, b) => a.start - b.start || b.end - a.end || compareSpans(a, b));
  const regions: { end: number; members: Span[] }[] = [];
  for (const span of byPosition) {
    const last = regions[regions.length - 1];
    if (last !== undefined && span.start < last.end) {
      last.end = Math.max(last.end, span.end);
      last.members.push(span);
    } else {
      regions.push({ end: span.end, members: [span] });
    }
  }
  return regions.flatMap(({ end, members }) =>
    resolveRegion(members, end, choices.find(({ rank }) => members.every((m) => rank.has(m.entity)))),
  );
}

/**
 * Check and compile each set's `overlap` once, at load. Returns the resolver,
 * and the sets without that key for `compileRuleSets`, which checks the rest.
 * `reported` holds the entities the loaded recognizers report: naming any
 * other would silently do nothing, so it refuses to load (D14/D20).
 */
export function compileOverlap(
  ruleSets: unknown,
  reported: ReadonlySet<string>,
): { ruleSets: unknown; resolve: (findings: readonly Span[]) => Span[] } {
  const choices: Choice[] = [];
  const resolve = (findings: readonly Span[]): Span[] => resolveOverlaps(findings, choices);
  if (!Array.isArray(ruleSets)) return { ruleSets, resolve };

  // A set without rules leaves a hole here: forEach skips it, and the index
  // in the other sets' error messages stays the one the config has.
  const others: unknown[] = [];
  ruleSets.forEach((set: unknown, i) => {
    if (set === null || typeof set !== "object" || Array.isArray(set)) {
      others[i] = set; // not a rule set: compileRuleSets refuses it
      return;
    }
    const { overlap, ...other } = set as Record<string, unknown>;
    if (overlap === undefined || other["rules"] !== undefined) others[i] = other;
    if (overlap === undefined) return;

    const where = `config.ruleSets[${i}]`;
    const strategy = STRATEGIES.find((s) => s === overlap);
    if (strategy === undefined) {
      throw new ConfigError(`${where}.overlap must be one of ${STRATEGIES.join(", ")}, got ${JSON.stringify(overlap)}`);
    }
    for (const key of Object.keys(other)) {
      if (key !== "entities" && key !== "rules") {
        throw new ConfigError(`unknown config key: ${JSON.stringify(`${where}.${key}`)}`);
      }
    }
    const entities = other["entities"];
    if (!Array.isArray(entities) || entities.length === 0) {
      throw new ConfigError(`${where}.entities must be a non-empty array`);
    }
    for (const entity of entities as unknown[]) {
      if (!reported.has(entity as string)) {
        throw new ConfigError(
          `${where} names ${JSON.stringify(entity)}, which no loaded recognizer reports: load its pack, or remove it`,
        );
      }
    }
    choices.push({ strategy, rank: new Map([...new Set(entities as string[])].map((entity, k) => [entity, k])) });
  });
  return { ruleSets: others, resolve };
}
