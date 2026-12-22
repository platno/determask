/**
 * The published schema against the code's BEHAVIOUR (D20). The claims ledger
 * checks that the file is what `pnpm schema` generates; here each default it
 * states is checked to be what leaving the key out really does, so a default
 * changed inline — not through its constant — fails too.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  createEngine,
  maskJson,
  patternRecognizer,
  restoreJson,
  type EngineConfig,
  type Recognizer,
} from "../src/index.js";

type Schema = Record<string, unknown> & { properties?: Record<string, Schema>; $defs?: Record<string, Schema> };
const schema = JSON.parse(readFileSync(new URL("../determask.schema.json", import.meta.url), "utf8")) as Schema;

/** Every `default` the schema states, by path. */
function statedDefaults(node: Schema, path: string): [string, unknown][] {
  return Object.entries(node.properties ?? {}).flatMap(([key, child]) => [
    ...("default" in child ? [[`${path}.${key}`, child["default"]] as [string, unknown]] : []),
    ...statedDefaults(child, `${path}.${key}`),
  ]);
}
const stated = new Map([
  ...statedDefaults(schema, "EngineConfig"),
  ...Object.entries(schema.$defs ?? {}).flatMap(([name, def]) => statedDefaults(def, name)),
]);

/** What a call did: its result, or the kind of error it threw. */
function outcome(run: () => unknown): unknown {
  try {
    return run();
  } catch (e) {
    return (e as Error).name;
  }
}

/** Reports one span of X at every score 0.00, 0.01 … 1.00. */
const everyScore: Recognizer = {
  id: "t.scores",
  entities: ["X"],
  locales: ["vi-VN"],
  analyze: () =>
    Array.from({ length: 101 }, (_, i) => ({ entity: "X", start: i, end: i + 1, score: i / 100, recognizer: "t.scores", trace: [] })),
};
const kept = (config: object): unknown =>
  outcome(() =>
    createEngine({ configVersion: 1, ...config }, { recognizers: [everyScore] })
      .analyze("x".repeat(101))
      .findings.map((f) => f.score),
  );

const nine: Recognizer = patternRecognizer({
  id: "t.nine",
  entity: "NINE",
  locales: ["*"],
  patterns: [{ name: "nine", regex: "\\d{9}", score: 0.9 }],
  examples: { match: ["⟪123456789⟫"], noMatch: ["1"] },
});
const engine = createEngine({ configVersion: 1 }, { recognizers: [nine] });
const nested = (depth: number): unknown => JSON.parse("[".repeat(depth) + "]".repeat(depth));
/** Which nesting depths, 0 to 300, are withheld. */
const depths = (run: (value: unknown) => unknown): unknown[] =>
  Array.from({ length: 301 }, (_, depth) => outcome(() => (run(nested(depth)), "ok")));

/** Scores of a bare value, and of one with its context word up to 60 letters away. */
const contextScores = (tuning: object): unknown => {
  const r = patternRecognizer({
    id: "t.context",
    entity: "CODE",
    locales: ["*"],
    patterns: [{ name: "code", regex: "ab\\d{3}", score: 0.5 }],
    context: ["code"],
    examples: { match: ["⟪ab123⟫"], noMatch: ["ab"] },
    ...tuning,
  });
  const e = createEngine({ configVersion: 1 }, { recognizers: [r] });
  return Array.from({ length: 61 }, (_, gap) => e.analyze(`code ${"x".repeat(gap)} ab123`).findings.map((f) => f.score));
};

/** For each defaulted key: what it does to the outcome, and a value that changes it. */
const probes: Record<string, { other: unknown; run: (set: (key: string) => object) => unknown }> = {
  "EngineConfig.locales.also": { other: ["hr-HR"], run: (set) => kept({ locales: { primary: "vi-VN", ...set("also") } }) },
  "EngineConfig.thresholds": { other: { default: 0.9 }, run: (set) => kept(set("thresholds")) },
  "EngineConfig.thresholds.default": { other: 0.51, run: (set) => kept({ thresholds: set("default") }) },
  "EngineConfig.thresholds.perEntity": { other: { X: 0.9 }, run: (set) => kept({ thresholds: set("perEntity") }) },
  "EngineConfig.onError": { other: "emit", run: (set) => kept(set("onError")) },
  "MaskJsonOptions.keys": { other: false, run: (set) => maskJson(engine, { "123456789": "x" }, set("keys")) },
  "MaskJsonOptions.numbers": { other: "keep", run: (set) => maskJson(engine, [123456789], set("numbers")) },
  "MaskJsonOptions.maxDepth": { other: 255, run: (set) => depths((v) => maskJson(engine, v, set("maxDepth"))) },
  "RestoreJsonOptions.strict": { other: false, run: (set) => outcome(() => restoreJson(engine, "⟦X_1⟧", {}, set("strict"))) },
  "RestoreJsonOptions.maxDepth": { other: 255, run: (set) => depths((v) => restoreJson(engine, v, {}, set("maxDepth"))) },
  "RestoreOptions.strict": { other: false, run: (set) => outcome(() => engine.restore("⟦X_1⟧", {}, set("strict"))) },
  "RestoreOptions.format": { other: "html", run: (set) => engine.restore("⟦X_1⟧", { "⟦X_1⟧": '<"' }, set("format")) },
  "PatternRecognizerSpec.contextBoost": { other: 0.3, run: (set) => contextScores(set("contextBoost")) },
  "PatternRecognizerSpec.window": { other: 39, run: (set) => contextScores(set("window")) },
};

describe("determask.schema.json — every stated default is what the code does", () => {
  it("has a probe for every default it states", () => {
    // AnonymizeOptions.scope allows one value and changes nothing yet.
    expect([...stated.keys()].filter((path) => path !== "AnonymizeOptions.scope").sort()).toEqual(Object.keys(probes).sort());
  });

  for (const [path, { other, run }] of Object.entries(probes)) {
    it(`${path}: leaving it out is the stated default`, () => {
      const omitted = run(() => ({}));
      expect(omitted).toEqual(run((key) => ({ [key]: stated.get(path) })));
      expect(omitted).not.toEqual(run((key) => ({ [key]: other }))); // the probe can tell
    });
  }
});

/** The keywords the configuration schema uses, and no others: an unknown one throws. */
function accepts(node: Schema, value: unknown): boolean {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
  const entries = isObject ? Object.entries(value) : [];
  const properties = node.properties ?? {};
  return Object.entries(node).every(([keyword, arg]) => {
    switch (keyword) {
      case "$schema": case "$id": case "$comment": case "$defs": case "title": case "description": case "default":
        return true;
      case "type":
        return arg === "object" ? isObject : arg === "array" ? Array.isArray(value) : typeof value === arg;
      case "const":
        return value === arg;
      case "required":
        return (arg as string[]).every((key) => isObject && Object.hasOwn(value, key));
      case "properties":
        return entries.every(([key, v]) => !Object.hasOwn(properties, key) || accepts(properties[key] as Schema, v));
      case "additionalProperties":
        return entries.every(([key, v]) => Object.hasOwn(properties, key) || (arg !== false && accepts(arg as Schema, v)));
      case "propertyNames":
        return entries.every(([key]) => new RegExp((arg as { pattern: string }).pattern, "u").test(key));
      case "items":
        return !Array.isArray(value) || value.every((v) => accepts(arg as Schema, v));
      case "minLength":
        return typeof value !== "string" || value.length >= (arg as number);
      case "minimum":
        return typeof value !== "number" || value >= (arg as number);
      case "maximum":
        return typeof value !== "number" || value <= (arg as number);
      default:
        throw new Error(`keyword not handled: ${keyword}`);
    }
  });
}

describe("determask.schema.json — accepts exactly the configurations the engine loads", () => {
  const valid: unknown[] = [
    { configVersion: 1 },
    { configVersion: 1, name: "", onError: "withhold", locales: { primary: "vi-VN", also: ["vi-VN"] }, thresholds: { default: 0, perEntity: { X: 1 } } },
    { configVersion: 1, locales: { primary: "vi-VN", also: [] }, thresholds: {} },
  ];
  const invalid: unknown[] = [
    null, "config", [], {},
    { configVersion: 2 },
    { configVersion: "1" },
    { configVersion: 1, tresholds: {} },
    { configVersion: 1, name: 7 },
    { configVersion: 1, onError: "emit" },
    ...["vi-VN", ["vi-VN"], {}, { primary: "" }, { primary: 1 }, { primary: "vi-VN", fallback: "en" }, { primary: "vi-VN", also: "vi" }, { primary: "vi-VN", also: [1] }]
      .map((locales) => ({ configVersion: 1, locales })),
    ...[0.5, [], { min: 0.5 }, { default: -0.1 }, { default: 1.1 }, { default: "0.5" }, { perEntity: [] }, { perEntity: { x: 0.5 } }, { perEntity: { X: 2 } }, { perEntity: { X: -1 } }, { perEntity: { X: "1" } }]
      .map((thresholds) => ({ configVersion: 1, thresholds })),
  ];
  const load = (config: unknown) => () => createEngine(config as EngineConfig, { recognizers: [everyScore] });

  for (const config of valid) {
    it(`both accept ${JSON.stringify(config)}`, () => {
      expect(load(config)).not.toThrow();
      expect(accepts(schema, config)).toBe(true);
    });
  }
  for (const config of invalid) {
    it(`both refuse ${JSON.stringify(config)}`, () => {
      expect(load(config)).toThrow(ConfigError);
      expect(accepts(schema, config)).toBe(false);
    });
  }
});
