/**
 * Ordered rule sets (D7). The likelihood vectors come from the
 * `LikelihoodAdjustment` reference cited in src/rules.ts.
 */
import { describe, expect, it } from "vitest";
import { foldText } from "../src/index.js";
import { ConfigError } from "../src/errors.js";
import { compileRuleSets, LIKELIHOOD_LEVEL, type Rule } from "../src/rules.js";
import type { RuleStep, Span } from "../src/types.js";

const VERY_UNLIKELY = 0;
const UNLIKELY = 0.25;
const POSSIBLE = 0.5;
const LIKELY = 0.75;
const VERY_LIKELY = 1;

const by = (levels: number): Rule => ({ type: "adjustment", levels });
const near = (levels: number, words: string[], window?: number): Rule => ({
  type: "hotword",
  words,
  levels,
  ...(window !== undefined ? { window } : {}),
});

/** Run `rules` on the marked value ⟪…⟫ of `marked`, starting at `score`. */
function run(rules: Rule[], marked: string, score = POSSIBLE, trace: RuleStep[] = []): Span | undefined {
  const start = marked.indexOf("⟪");
  const end = marked.indexOf("⟫") - 1;
  const original = marked.replace(/[⟪⟫]/gu, "");
  const span: Span = { entity: "X", start, end, score, recognizer: "t", trace };
  const out = compileRuleSets([{ entities: ["X"], rules }], new Set(["X"]))([span], { original, folded: foldText(original) });
  expect(out.length).toBeLessThanOrEqual(1);
  return out[0];
}
const score = (rules: Rule[], marked: string, base?: number) => run(rules, marked, base)?.score;

describe("the likelihood +1/-1 clamp vector (ROADMAP M1)", () => {
  const vectors: [string, number, number[], number][] = [
    ["the reference's example: VERY_LIKELY +1 -1 is LIKELY", VERY_LIKELY, [1, -1], LIKELY],
    ["the other order: VERY_LIKELY -1 +1 is VERY_LIKELY", VERY_LIKELY, [-1, 1], VERY_LIKELY],
    ["the lower edge: VERY_UNLIKELY -1 +1 is UNLIKELY", VERY_UNLIKELY, [-1, 1], UNLIKELY],
    ["the lower edge, other order: VERY_UNLIKELY +1 -1 is VERY_UNLIKELY", VERY_UNLIKELY, [1, -1], VERY_UNLIKELY],
    ["POSSIBLE +1 is LIKELY", POSSIBLE, [1], LIKELY],
    ["POSSIBLE -1 is UNLIKELY", POSSIBLE, [-1], UNLIKELY],
    ["away from the edges, order does not matter", POSSIBLE, [1, -1], POSSIBLE],
    ["never above VERY_LIKELY", LIKELY, [1, 1, 1], VERY_LIKELY],
    ["never below VERY_UNLIKELY", UNLIKELY, [-1, -1, -1], VERY_UNLIKELY],
    ["a step of several levels is clamped too", POSSIBLE, [9, -1], LIKELY],
    ["a score between two levels is clamped at the edge", 0.9, [1, -1], LIKELY],
  ];
  for (const [what, base, levels, expected] of vectors) {
    it(what, () => {
      expect(score(levels.map(by), "⟪v⟫", base)).toBe(expected);
    });
  }

  it("traces every step with the clamped score before and after it", () => {
    const pattern: RuleStep = { rule: "pattern:p", scoreAfter: 1 };
    expect(run([by(1), by(-1)], "⟪v⟫", 1, [pattern])!.trace).toEqual([
      pattern,
      { rule: "adjustment", detail: "1", scoreBefore: 1, scoreAfter: 1 },
      { rule: "adjustment", detail: "-1", scoreBefore: 1, scoreAfter: 0.75 },
    ]);
  });

  it("agrees with whole-level arithmetic on random step sequences", () => {
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 500; i++) {
      let level = rand(5);
      const base = level * LIKELIHOOD_LEVEL;
      const steps = Array.from({ length: 1 + rand(6) }, () => (1 + rand(3)) * (rand(2) === 0 ? 1 : -1));
      for (const s of steps) level = level + s > 4 ? 4 : level + s < 0 ? 0 : level + s;
      expect(score(steps.map(by), "⟪v⟫", base), `${base} ${steps}`).toBe(level / 4);
    }
  });
});

describe("hotword rules", () => {
  it("raise the score for a whole word before or after the value, folded", () => {
    expect(score([near(1, ["mã bn"])], "Ma  BN: ⟪24001234⟫")).toBe(LIKELY);
    expect(score([near(1, ["mrn"])], "⟪24001234⟫ (MRN)")).toBe(LIKELY);
    expect(score([near(1, ["mrn"])], "MRN⟪24001234⟫")).toBe(LIKELY);
    expect(score([near(1, ["mrn"])], "⟪24001234⟫")).toBe(POSSIBLE);
    expect(score([near(1, ["code"])], "barcode ⟪24001234⟫")).toBe(POSSIBLE);
    expect(score([near(1, ["code"])], "codex ⟪24001234⟫")).toBe(POSSIBLE);
    expect(score([near(1, ["code"])], "code barcode ⟪24001234⟫")).toBe(LIKELY);
  });

  it("stop at the nearest other number, on both sides", () => {
    expect(score([near(1, ["mrn"])], "mrn 42 ⟪24001234⟫")).toBe(POSSIBLE);
    expect(score([near(1, ["mrn"])], "⟪24001234⟫ 42 mrn")).toBe(POSSIBLE);
  });

  it("look exactly `window` folded units away, 40 by default", () => {
    expect(score([near(1, ["mrn"], 4)], "mrn ⟪v⟫")).toBe(LIKELY);
    expect(score([near(1, ["mrn"], 3)], "mrn ⟪v⟫")).toBe(POSSIBLE);
    expect(score([near(1, ["mrn"], 4)], "⟪v⟫ mrn.")).toBe(LIKELY);
    expect(score([near(1, ["mrn"], 3)], "⟪v⟫ mrn.")).toBe(POSSIBLE);
    expect(score([near(1, ["mrn"])], `mrn${".".repeat(37)}⟪v⟫`)).toBe(LIKELY);
    expect(score([near(1, ["mrn"])], `mrn${".".repeat(38)}⟪v⟫`)).toBe(POSSIBLE);
  });

  it("find the value through folding that changes the text's length", () => {
    expect(score([near(1, ["mrn"], 4)], "ßßß \u200b\u200b 😀 mrn ⟪v⟫")).toBe(LIKELY);
  });

  it("lower the score only for a word BEFORE the value (D8)", () => {
    expect(score([near(-1, ["invoice"])], "invoice ⟪24001234⟫")).toBe(UNLIKELY);
    expect(score([near(-1, ["invoice"])], "⟪24001234⟫ invoice")).toBe(POSSIBLE);
  });

  it("do not lower a value whose own label is nearer (D8)", () => {
    const context = (detail?: string): RuleStep[] => [{ rule: "context", ...(detail !== undefined ? { detail } : {}) }];
    const lower = [near(-1, ["invoice"])];
    expect(run(lower, "Invoice to the patient, HP ⟪v⟫", POSSIBLE, context("HP"))!.score).toBe(POSSIBLE);
    expect(run(lower, "HP on the invoice ⟪v⟫", POSSIBLE, context("HP"))!.score).toBe(UNLIKELY);
    expect(run(lower, "invoice ⟪v⟫ HP", POSSIBLE, context("HP"))!.score).toBe(UNLIKELY);
    // The same place: a tie keeps the value masked.
    expect(run(lower, "patient invoice ⟪v⟫", POSSIBLE, context("patient invoice"))!.score).toBe(POSSIBLE);
    // Steps that name no word, or are not context, shield nothing.
    expect(run(lower, "invoice HP ⟪v⟫", POSSIBLE, context())!.score).toBe(UNLIKELY);
    expect(run(lower, "invoice HP ⟪v⟫", POSSIBLE, context(" "))!.score).toBe(UNLIKELY);
    expect(run(lower, "invoice HP ⟪v⟫", POSSIBLE, [{ rule: "validator", detail: "HP" }])!.score).toBe(UNLIKELY);
  });

  it("order decides whether a raising word is there to shield the value", () => {
    const [up, down] = [near(1, ["hp"]), near(-1, ["invoice"])];
    expect(score([up, down], "invoice, hp ⟪v⟫")).toBe(LIKELY);
    expect(score([down, up], "invoice, hp ⟪v⟫")).toBe(POSSIBLE);
  });

  it("trace the nearest word: context when it raises, hotword when it lowers", () => {
    expect(run([near(1, ["mrn", "patient"])], "mrn of patient ⟪v⟫")!.trace).toEqual([
      { rule: "context", detail: "patient", scoreBefore: 0.5, scoreAfter: 0.75 },
    ]);
    expect(run([near(-1, ["lot", "invoice"])], "lot, invoice ⟪v⟫")!.trace).toEqual([
      { rule: "hotword", detail: "invoice", scoreBefore: 0.5, scoreAfter: 0.25 },
    ]);
    expect(run([near(-1, ["invoice", "lot"])], "lot, invoice ⟪v⟫")!.trace[0]!.detail).toBe("invoice");
  });
});

describe("exclusion rules", () => {
  const hotline: Rule = { type: "exclusion", values: ["Đường dây nóng"] };

  it("drop a finding whose whole value is listed, folded", () => {
    expect(run([hotline], "gọi ⟪DUONG DAY NONG⟫")).toBeUndefined();
    expect(run([hotline], "gọi ⟪duong day nong 2⟫")).toBeDefined();
    expect(run([hotline], "gọi ⟪duong day⟫")).toBeDefined();
  });

  it("are final: no later rule brings the finding back", () => {
    expect(run([hotline, by(4)], "⟪Đường dây nóng⟫")).toBeUndefined();
  });
});

describe("compileRuleSets", () => {
  const span = (entity: string): Span => ({ entity, start: 0, end: 1, score: 1, recognizer: "t", trace: [] });
  const views = { original: "v", folded: foldText("v") };

  it("applies sets in declared order, each to its own entities, once per entity", () => {
    const apply = compileRuleSets(
      [
        { entities: ["X", "Y", "Y"], rules: [by(1)] },
        { entities: ["X"], rules: [by(-1)] },
        { entities: ["Y"], rules: [by(-1), by(-1)] },
        { entities: ["Y"], rules: [by(1)] },
      ],
      new Set(["X", "Y", "Z"]),
    );
    expect(apply(["X", "Y", "Z"].map(span), views).map((f) => f.score)).toEqual([0.75, 0.75, 1]);
    const twice = compileRuleSets([{ entities: ["X", "X"], rules: [by(-1)] }], new Set(["X"]));
    expect(twice([span("X")], views)[0]!.score).toBe(0.75);
  });

  it("leaves findings alone without rule sets, and never edits the recognizer's own span", () => {
    const original = span("X");
    expect(compileRuleSets(undefined, new Set())([original], views)).toEqual([original]);
    expect(compileRuleSets([], new Set())([original], views)).toEqual([original]);
    compileRuleSets([{ entities: ["X"], rules: [by(-1)] }], new Set(["X"]))([original], views);
    expect(original).toEqual(span("X"));
  });

  const set = (rule: unknown) => [{ entities: ["X"], rules: [rule] }];
  const bad: [string, unknown, RegExp][] = [
    ["rule sets that are not an array", {}, /ruleSets must be an array/],
    ["null rule sets", null, /ruleSets must be an array/],
    ["a set that is null", [null], /ruleSets\[0\] must be an object/],
    ["a set that is a string", ["X"], /must be an object/],
    ["a set that is an array", [[]], /must be an object/],
    ["an unknown key in a set", [{ entities: ["X"], rules: [by(1)], enabled: false }], /ruleSets\[0\]\.enabled/],
    ["no entities", [{ entities: [], rules: [by(1)] }], /entities must be a non-empty array/],
    ["entities that are not an array", [{ entities: "X", rules: [by(1)] }], /entities must be a non-empty array/],
    ["no rules", [{ entities: ["X"], rules: [] }], /rules must be a non-empty array/],
    ["an entity nothing reports", [{ entities: ["TYPO"], rules: [by(1)] }], /"TYPO", which no loaded recognizer reports/],
    ["a rule that is null", set(null), /rules\[0\]\.type must be/],
    ["an unknown rule type", set({ type: "hotwords" }), /rules\[0\]\.type must be/],
    ["an inherited property name as rule type", set({ type: "constructor" }), /rules\[0\]\.type must be/],
    ["an unknown key in a rule", set({ type: "adjustment", levels: 1, level: 1 }), /rules\[0\]\.level"/],
    ["a key of another rule type", set({ type: "exclusion", values: ["a"], levels: 1 }), /rules\[0\]\.levels"/],
    ["levels of zero", set(by(0)), /levels must be a non-zero integer/],
    ["fractional levels", set(by(0.5)), /levels must be a non-zero integer/],
    ["missing levels", set({ type: "hotword", words: ["a"] }), /levels must be a non-zero integer/],
    ["no hotwords", set(near(1, [])), /words must be a non-empty array/],
    ["a hotword that folds to nothing", set(near(1, ["\u200b"])), /words: every entry/],
    ["a hotword that is not a string", set(near(1, [7 as never])), /words: every entry/],
    ["a window of zero", set(near(1, ["a"], 0)), /window must be a positive integer/],
    ["a fractional window", set(near(1, ["a"], 1.5)), /window must be a positive integer/],
    ["missing exclusion values", set({ type: "exclusion" }), /values must be a non-empty array/],
  ];
  for (const [what, ruleSets, message] of bad) {
    it(`refuses ${what}`, () => {
      const compile = () => compileRuleSets(ruleSets, new Set(["X"]));
      expect(compile).toThrow(ConfigError);
      expect(compile).toThrow(message);
    });
  }
});
