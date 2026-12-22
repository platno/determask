/**
 * Overlap strategies (D10). The fixture and its results are the example in
 * the header of src/overlap.ts: change one and change the other.
 */
import { describe, expect, it } from "vitest";
import { ConfigError, createEngine, type Recognizer, type Span } from "../src/index.js";
import type { OverlapRuleSet, OverlapStrategy } from "../src/overlap.js";

const span = (entity: string, start: number, end: number, score: number): Span => ({
  entity,
  start,
  end,
  score,
  recognizer: "t",
  trace: [],
});
const reports: Recognizer = {
  id: "t",
  entities: ["URL", "PHONE_NUMBER", "PERSON", "OTHER"],
  locales: ["*"],
  analyze: () => [],
};
const engineWith = (...ruleSets: OverlapRuleSet[]) =>
  createEngine({ configVersion: 1, ruleSets }, { recognizers: [reports] });

const TEXT = "see https://example.com/0912345678/An Nguyen now";
const find = (entity: string, value: string, score: number): Span => {
  const start = TEXT.indexOf(value);
  return span(entity, start, start + value.length, score);
};
const URL_FOUND = find("URL", "https://example.com/0912345678/An", 0.6);
const PHONE_FOUND = find("PHONE_NUMBER", "0912345678", 0.9); // nested in the URL
const PERSON_FOUND = find("PERSON", "An Nguyen", 0.7); // overlaps the URL's end
const FOUND = [URL_FOUND, PHONE_FOUND, PERSON_FOUND];
const ENTITIES = ["URL", "PHONE_NUMBER", "PERSON"];

const UNION = {
  text: "see ⟦PHONE_NUMBER_1⟧ now",
  map: { "⟦PHONE_NUMBER_1⟧": "https://example.com/0912345678/An Nguyen" },
};
const TRIM = {
  text: "see ⟦URL_1⟧⟦PHONE_NUMBER_1⟧⟦URL_2⟧⟦PERSON_1⟧ now",
  map: {
    "⟦URL_1⟧": "https://example.com/",
    "⟦PHONE_NUMBER_1⟧": "0912345678",
    "⟦URL_2⟧": "/",
    "⟦PERSON_1⟧": "An Nguyen",
  },
};
const DOCUMENTED: Record<OverlapStrategy, { text: string; map: Record<string, string> }> = {
  union: UNION,
  "merge-contained": {
    text: "see ⟦URL_1⟧⟦PERSON_1⟧ now",
    map: { "⟦URL_1⟧": "https://example.com/0912345678/", "⟦PERSON_1⟧": "An Nguyen" },
  },
  trim: TRIM,
  ordered: {
    text: "see ⟦URL_1⟧⟦PERSON_1⟧ now",
    map: { "⟦URL_1⟧": "https://example.com/0912345678/An", "⟦PERSON_1⟧": " Nguyen" },
  },
};
const STRATEGIES = Object.keys(DOCUMENTED) as OverlapStrategy[];

describe("one fixture, nested and partially overlapping, under each strategy (D10)", () => {
  for (const overlap of STRATEGIES) {
    it(`${overlap}: gives the documented result, which restores exactly`, () => {
      const engine = engineWith({ entities: ENTITIES, overlap });
      const masked = engine.anonymize(TEXT, FOUND);
      expect(masked).toMatchObject(DOCUMENTED[overlap]);
      expect(Object.keys(masked.map)).toEqual(Object.keys(DOCUMENTED[overlap].map));
      expect(engine.restore(masked.text, masked.map)).toBe(TEXT);
    });
  }

  it("ordered: another order of the entities, another result; a repeated entity keeps its first place", () => {
    const entities = ["PHONE_NUMBER", "URL", "PERSON", "PHONE_NUMBER"];
    const { map } = engineWith({ entities, overlap: "ordered" }).anonymize(TEXT, FOUND);
    expect(Object.values(map)).toEqual(["https://example.com/", "0912345678", "/An", " Nguyen"]);
  });

  it("ordered: the score decides between findings of one entity", () => {
    const { map } = engineWith({ entities: ["URL"], overlap: "ordered" }).anonymize("abcdef", [
      span("URL", 0, 4, 0.5),
      span("URL", 2, 6, 0.8),
    ]);
    expect(Object.values(map)).toEqual(["ab", "cdef"]);
  });

  it("merge-contained: a finding that starts or ends with its container is inside it", () => {
    const engine = engineWith({ entities: ENTITIES, overlap: "merge-contained" });
    const url = span("URL", 0, 6, 0.5);
    expect(engine.anonymize("abcdef", [url, span("PERSON", 0, 2, 0.9)]).text).toBe("⟦URL_1⟧");
    expect(engine.anonymize("abcdef", [url, span("PERSON", 4, 6, 0.9)]).text).toBe("⟦URL_1⟧");
  });

  it("merge-contained: of two findings over one range, the higher score labels it", () => {
    const both = [span("PERSON", 0, 3, 0.5), span("URL", 0, 3, 0.8)];
    expect(engineWith({ entities: ENTITIES, overlap: "merge-contained" }).anonymize("abc", both).text).toBe("⟦URL_1⟧");
  });
});

describe("which rule set decides", () => {
  it("union, when no set chooses a strategy", () => {
    const rules = [{ type: "adjustment", levels: 1 }] as const;
    expect(createEngine({ configVersion: 1 }).anonymize(TEXT, FOUND)).toMatchObject(UNION);
    expect(engineWith({ entities: ENTITIES, rules }).anonymize(TEXT, FOUND)).toMatchObject(UNION);
  });

  it("union, when a region holds an entity the set does not name; other regions keep the set's strategy", () => {
    const engine = engineWith({ entities: ["URL", "PHONE_NUMBER"], overlap: "trim" });
    expect(engine.anonymize(TEXT, FOUND)).toMatchObject(UNION);
    const apart = [URL_FOUND, PHONE_FOUND, find("PERSON", "now", 0.7)];
    expect(engine.anonymize(TEXT, apart).text).toBe("see ⟦URL_1⟧⟦PHONE_NUMBER_1⟧⟦URL_2⟧ Nguyen ⟦PERSON_1⟧");
  });

  it("the first set that names every entity of the region", () => {
    const narrow: OverlapRuleSet = { entities: ["URL", "OTHER"], overlap: "ordered" };
    const trim: OverlapRuleSet = { entities: ENTITIES, overlap: "trim" };
    const union: OverlapRuleSet = { entities: ENTITIES, overlap: "union" };
    expect(engineWith(narrow, trim, union).anonymize(TEXT, FOUND)).toMatchObject(TRIM);
    expect(engineWith(narrow, union, trim).anonymize(TEXT, FOUND)).toMatchObject(UNION);
  });

  it("a set may hold both rules and a strategy, and both apply", () => {
    const finds: Recognizer = { ...reports, analyze: () => FOUND };
    const ruleSets: OverlapRuleSet[] = [
      { entities: ENTITIES, overlap: "trim", rules: [{ type: "exclusion", values: ["0912345678"] }] },
    ];
    const engine = createEngine({ configVersion: 1, ruleSets }, { recognizers: [finds] });
    expect(engine.anonymize(TEXT, engine.analyze(TEXT).findings).text).toBe("see ⟦URL_1⟧⟦PERSON_1⟧ now");
  });
});

describe("a malformed strategy refuses to load (D14, D20)", () => {
  const bad: [string, unknown, RegExp][] = [
    ["an unknown strategy", { entities: ["URL"], overlap: "none" }, /ruleSets\[1\]\.overlap must be one of .*"none"/u],
    ["a null strategy", { entities: ["URL"], overlap: null }, /\.overlap must be one of .*null/u],
    ["an unknown key", { entities: ["URL"], overlap: "trim", rulez: [] }, /unknown config key: .*ruleSets\[1\]\.rulez/u],
    ["no entities", { overlap: "trim" }, /ruleSets\[1\]\.entities must be a non-empty array/u],
    ["empty entities", { entities: [], overlap: "trim" }, /entities must be a non-empty array/u],
    ["an entity nothing reports", { entities: ["URL", "NOPE"], overlap: "trim" }, /ruleSets\[1\] names "NOPE"/u],
    ["empty rules", { entities: ["URL"], overlap: "trim", rules: [] }, /ruleSets\[1\]\.rules must be a non-empty array/u],
    ["neither rules nor a strategy", { entities: ["URL"], overlap: undefined }, /ruleSets\[1\]\.rules must be/u],
    ["null instead of a set", null, /ruleSets\[1\] must be an object/u],
    ["a string instead of a set", "trim", /ruleSets\[1\] must be an object/u],
    ["an array instead of a set", [], /ruleSets\[1\] must be an object/u],
  ];
  for (const [what, set, message] of bad) {
    it(`refuses ${what}`, () => {
      const load = () => engineWith({ entities: ["URL"], overlap: "trim" }, set as OverlapRuleSet);
      expect(load).toThrow(ConfigError);
      expect(load).toThrow(message);
    });
  }

  it("refuses rule sets that are not an array", () => {
    expect(() => createEngine({ configVersion: 1, ruleSets: {} } as never)).toThrow(ConfigError);
  });
});

describe("every strategy, on seeded random findings", () => {
  // The oracle knows only which characters some finding covered.
  const ALPHABET = [..."abcdefghij"];
  let seed = 10;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;

  for (const overlap of STRATEGIES) {
    it(`${overlap}: masks exactly the covered characters, restores, and ignores the findings' order`, () => {
      const engine = engineWith({ entities: ENTITIES, overlap });
      for (let k = 0; k < 5_000; k++) {
        const text = Array.from({ length: 1 + rand(20) }, () => ALPHABET[rand(ALPHABET.length)]).join("");
        const spans = Array.from({ length: 1 + rand(6) }, () => {
          const start = rand(text.length);
          return span(ENTITIES[rand(3)] as string, start, start + 1 + rand(text.length - start), rand(5) / 4);
        });
        const label = `case ${k}: ${JSON.stringify({ text, spans })}`;
        const { text: masked, map } = engine.anonymize(text, spans);
        const clear = [...text].filter((_, i) => !spans.some((s) => s.start <= i && i < s.end)).join("");
        expect(masked.replace(/⟦[A-Z_]+_\d+⟧/gu, ""), label).toBe(clear);
        expect(engine.restore(masked, map), label).toBe(text);
        expect(engine.anonymize(text, [...spans].reverse()), label).toEqual({ text: masked, map, report: expect.anything() });
      }
    });
  }

  it("stays near linear when one region holds very many findings", () => {
    // 100,000 nested findings: comparing each with every other would take minutes.
    const n = 100_000;
    const nested = Array.from({ length: n }, (_, i) => span("URL", i, 2 * n - i, i / n));
    const { report } = engineWith({ entities: ["URL"], overlap: "trim" }).anonymize("x".repeat(2 * n), nested);
    expect(report.counts).toEqual({ URL: 2 * n - 1 });
  });
});
