import { describe, expect, it } from "vitest";
import {
  ConfigError,
  createEngine,
  foldText,
  matchKnownValues,
  patternRecognizer,
  RestoreError,
  WithheldError,
  type AnalyzeOptions,
  type EngineConfig,
  type Recognizer,
  type Span,
} from "../src/index.js";
import type { Rule } from "../src/rules.js";

const config: EngineConfig = { configVersion: 1, name: "test" };

const span = (entity: string, start: number, end: number, score = 1): Span => ({
  entity,
  start,
  end,
  score,
  recognizer: "test",
  trace: [],
});

describe("config validation — fail closed at load (F13/F14, D20)", () => {
  const bad: [string, unknown][] = [
    ["null", null],
    ["an array", []],
    ["a string", "config"],
    ["an unknown top-level key", { configVersion: 1, residualCheck: {} }],
    ["a missing configVersion", {}],
    ["an unsupported configVersion", { configVersion: 2 }],
    ["a non-string name", { configVersion: 1, name: 7 }],
    ["an unknown onError mode", { configVersion: 1, onError: "emit" }],
    ["locales that are not an object", { configVersion: 1, locales: "vi-VN" }],
    ["locales as an array", { configVersion: 1, locales: ["vi-VN"] }],
    ["an unknown key inside locales", { configVersion: 1, locales: { primary: "vi-VN", fallback: "en" } }],
    ["a missing locales.primary", { configVersion: 1, locales: {} }],
    ["an empty locales.primary", { configVersion: 1, locales: { primary: "" } }],
    ["locales.also that is not an array", { configVersion: 1, locales: { primary: "vi-VN", also: "en-US" } }],
    ["locales.also holding a non-string", { configVersion: 1, locales: { primary: "vi-VN", also: [1] } }],
  ];
  for (const [what, value] of bad) {
    it(`refuses ${what}`, () => {
      expect(() => createEngine(value as EngineConfig)).toThrow(ConfigError);
    });
  }

  it("accepts a complete valid config, with recognizers for every locale it declares", () => {
    const serves = (id: string, locale: string) => ({ id, entities: ["X"], locales: [locale], analyze: () => [] });
    expect(() =>
      createEngine(
        {
          configVersion: 1,
          name: "full",
          locales: { primary: "vi-VN", also: ["en-US"] },
          thresholds: { default: 0.6, perEntity: { X: 0.7 } },
          onError: "withhold",
        },
        { recognizers: [serves("t.vi", "vi-VN"), serves("t.en", "en")] },
      ),
    ).not.toThrow();
  });

  it("names the offending key without echoing config values", () => {
    expect(() => createEngine({ configVersion: 1, secret: "Nguyễn" } as never)).toThrow(/"secret"/);
    try {
      createEngine({ configVersion: 1, secret: "Nguyễn" } as never);
    } catch (e) {
      expect((e as Error).message).not.toContain("Nguyễn");
    }
  });
});

describe("thresholds (D7)", () => {
  const scored = (entity: string, score: number) => ({
    id: `t.${entity}.${score}`,
    entities: [entity],
    locales: ["*"],
    analyze: () => [{ entity, start: 0, end: 1, score, recognizer: `t.${entity}`, trace: [] }],
  });
  const entities = (config: EngineConfig, ...rs: ReturnType<typeof scored>[]) =>
    createEngine(config, { recognizers: rs }).analyze("x").findings.map((f) => `${f.entity}:${f.score}`);

  it("drops findings below the default threshold of 0.5, and keeps those at it", () => {
    expect(entities(config, scored("A", 0.49), scored("B", 0.5), scored("C", 0.9))).toEqual(["B:0.5", "C:0.9"]);
  });

  it("uses a configured default", () => {
    expect(entities({ configVersion: 1, thresholds: { default: 0.8 } }, scored("A", 0.6), scored("B", 0.9))).toEqual(["B:0.9"]);
  });

  it("uses a per-entity threshold over the default", () => {
    const c: EngineConfig = { configVersion: 1, thresholds: { default: 0.8, perEntity: { A: 0.2 } } };
    expect(entities(c, scored("A", 0.3), scored("B", 0.3))).toEqual(["A:0.3"]);
  });

  it("always keeps known values (score 1)", () => {
    const engine = createEngine({ configVersion: 1, thresholds: { default: 1 } });
    expect(engine.analyze("Hoa", { knownValues: { PERSON: ["Hoa"] } }).findings).toHaveLength(1);
  });

  const bad: [string, unknown][] = [
    ["thresholds that are not an object", 0.5],
    ["an unknown key inside thresholds", { min: 0.5 }],
    ["a default above 1", { default: 1.2 }],
    ["a non-numeric default", { default: "0.5" }],
    ["perEntity that is not an object", { perEntity: [] }],
    ["a perEntity id that is not SCREAMING_SNAKE", { perEntity: { phone: 0.5 } }],
    ["a perEntity value out of range", { perEntity: { PHONE_NUMBER: -1 } }],
  ];
  for (const [what, thresholds] of bad) {
    it(`refuses ${what}`, () => {
      expect(() => createEngine({ configVersion: 1, thresholds } as never)).toThrow(ConfigError);
    });
  }
});

describe("ordered rule sets (D7)", () => {
  const eightDigits = patternRecognizer({
    id: "t.mrn",
    entity: "MRN",
    locales: ["*"],
    patterns: [{ name: "eight", regex: "\\d{8}", score: 0.5 }],
    examples: { match: ["⟪24001234⟫"], noMatch: ["2400"] },
  });
  const rules = (...list: Rule[]) => ({ configVersion: 1 as const, ruleSets: [{ entities: ["MRN"], rules: list }] });
  const mask = (c: Parameters<typeof createEngine>[0], text: string, options?: AnalyzeOptions) => {
    const engine = createEngine(c, { recognizers: [eightDigits] });
    return engine.anonymize(text, engine.analyze(text, options).findings).text;
  };

  it("run before the threshold: a lowered finding is dropped, a raised one kept", () => {
    expect(mask(rules({ type: "hotword", words: ["lot"], levels: -1 }), "lot 24001234, MRN 24005678")).toBe(
      "lot 24001234, MRN ⟦MRN_1⟧",
    );
    const strict = { ...rules({ type: "hotword", words: ["mrn"], levels: 1 }), thresholds: { default: 0.75 } };
    expect(mask(strict, "MRN 24005678, lot 24001234")).toBe("MRN ⟦MRN_1⟧, lot 24001234");
  });

  it("a value a hotword vouched for is masked everywhere (D11), even where a rule lowered it", () => {
    const c = rules({ type: "hotword", words: ["mrn"], levels: 1 }, { type: "hotword", words: ["lot"], levels: -1 });
    expect(mask(c, "MRN 24001234; lot 24001234")).toBe("MRN ⟦MRN_1⟧; lot ⟦MRN_1⟧");
  });

  it("never unmask a known value", () => {
    const c = rules({ type: "exclusion", values: ["24001234"] }, { type: "adjustment", levels: -4 });
    expect(mask(c, "24001234")).toBe("24001234");
    expect(mask(c, "24001234", { knownValues: { MRN: ["24001234"] } })).toBe("⟦MRN_1⟧");
  });

  it("run on the best-supported duplicate, so a clamped tie cannot lose its validator", () => {
    const at = (id: string, score: number, rule: string) => ({
      id,
      entities: ["MRN"],
      locales: ["*"],
      analyze: () => [{ entity: "MRN", start: 0, end: 3, score, recognizer: id, trace: [{ rule }] }],
    });
    const recognizers = [at("weak", 0.9, "pattern"), at("strong", 1, "validator")];
    const { findings } = createEngine(rules({ type: "adjustment", levels: 1 }), { recognizers }).analyze("abc abc");
    expect(findings.map((f) => f.recognizer)).toEqual(["strong", "core.propagation"]);
  });

  it("refuse to load when they are malformed, or name an entity nothing reports", () => {
    expect(() => createEngine(rules({ type: "adjustment", levels: 0 }), { recognizers: [eightDigits] })).toThrow(ConfigError);
    expect(() => createEngine(rules({ type: "adjustment", levels: 1 }))).toThrow(ConfigError);
  });
});

describe("same-type duplicates are removed in the analyzer (D10)", () => {
  const at = (id: string, entity: string, score: number) => ({
    id,
    entities: [entity],
    locales: ["*"],
    analyze: () => [{ entity, start: 0, end: 3, score, recognizer: id, trace: [] }],
  });

  it("keeps only the highest-scoring span of one entity over one range", () => {
    const engine = createEngine(config, { recognizers: [at("a", "X", 0.6), at("b", "X", 0.9), at("c", "X", 0.7)] });
    const { findings } = engine.analyze("abc");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ recognizer: "b", score: 0.9 });
  });

  it("keeps the first on a tie", () => {
    const engine = createEngine(config, { recognizers: [at("a", "X", 0.6), at("b", "X", 0.6)] });
    expect(engine.analyze("abc").findings[0]!.recognizer).toBe("a");
  });

  it("keeps spans of DIFFERENT entities over the same range — the anonymizer resolves those", () => {
    const engine = createEngine(config, { recognizers: [at("a", "X", 0.6), at("b", "Y", 0.6)] });
    expect(engine.analyze("abc").findings).toHaveLength(2);
  });
});

describe("analyze", () => {
  it("returns no findings without knownValues or recognizers", () => {
    expect(createEngine(config).analyze("Nguyễn Văn An, 0912345678").findings).toEqual([]);
  });

  it("leaves a numbers-only string untouched when nothing is known (F2)", () => {
    const text = "Invoice 0312345678, qty 1000000, ts 1732521600, glucose 5.4";
    expect(createEngine(config).analyze(text, { knownValues: {} }).findings).toEqual([]);
  });

  it("returns findings sorted by start, then end", () => {
    const { findings } = createEngine(config).analyze("Hoa An Hoa", {
      knownValues: { PERSON: ["Hoa", "An"] },
    });
    expect(findings.map((f) => [f.start, f.end])).toEqual([
      [0, 3],
      [4, 6],
      [7, 10],
    ]);
  });

  it("withholds a knownValues entity id that is not SCREAMING_SNAKE", () => {
    const engine = createEngine(config);
    expect(() => engine.analyze("Hoa", { knownValues: { person: ["Hoa"] } })).toThrow(WithheldError);
  });
});

describe("analyze — a format character inside a value does not hide it (D4)", () => {
  const recognizer = (id: string, entity: string, regex: string, match: string, extra = {}) =>
    patternRecognizer({
      id,
      entity,
      locales: ["*"],
      patterns: [{ name: id, regex, score: 0.6 }],
      examples: { match: [match], noMatch: ["none"] },
      ...extra,
    });
  const email = recognizer("t.email", "EMAIL_ADDRESS", "[a-z0-9.]+@[a-z0-9]+\\.[a-z]{2,63}", "⟪a@example.com⟫");
  const cccd = recognizer("t.cccd", "VN_PERSONAL_ID", "(?<!\\d)0\\d{11}(?!\\d)", "⟪001099012345⟫");
  const passport = recognizer("t.passport", "PASSPORT", "[a-z]\\d{7}(?!\\d)", "passport ⟪B1234567⟫", {
    patterns: [{ name: "t.passport", regex: "[a-z]\\d{7}(?!\\d)", score: 0.3 }],
    context: ["passport"],
  });
  const recognizers = [email, cccd, passport];
  const engine = createEngine(config, { recognizers });
  const knownValues = { PERSON: ["Nguyễn", "An Hoa", "Lê"] };
  const mask = (text: string, e = engine) => e.anonymize(text, e.analyze(text, { knownValues }).findings);

  // U+E0001 is a format character of two UTF-16 units.
  for (const [name, hidden] of [["U+200B", "\u200b"], ["U+00AD", "\u00ad"], ["U+E0001", "\u{e0001}"]] as const) {
    for (const [entity, value] of [
      ["PERSON", `Ngu${hidden}yễn`],
      ["EMAIL_ADDRESS", `jane.d${hidden}oe@example.com`],
      ["EMAIL_ADDRESS", `jane.doe@exam${hidden}${hidden}ple.com`],
      ["VN_PERSONAL_ID", `001099${hidden}012345`],
      ["VN_PERSONAL_ID", [..."001099012345"].join(hidden)],
    ] as const) {
      it(`finds ${JSON.stringify(value)} whole, with ${name} inside the span`, () => {
        const text = `😀 BN ${value}, tái khám`;
        const start = text.indexOf(value);
        const { findings } = engine.analyze(text, { knownValues });
        expect(findings).toContainEqual(expect.objectContaining({ entity, start, end: start + value.length }));
        expect(mask(text)).toMatchObject({ text: `😀 BN ⟦${entity}_1⟧, tái khám`, map: { [`⟦${entity}_1⟧`]: value } });
      });
    }
  }

  it("still reads one between words as a space, as Thai and Khmer write it", () => {
    const { findings } = engine.analyze("BN An\u200bHoa.", { knownValues });
    expect(findings.map((f) => [f.entity, f.start, f.end])).toEqual([["PERSON", 3, 9]]);
  });

  it("reports a value both readings find once, without the format characters beside it", () => {
    const text = "\u200bLê\u00ad\u{e0001} Lê, \u200b001099012345\u200b";
    const { findings } = engine.analyze(text, { knownValues });
    expect(findings.map((f) => text.slice(f.start, f.end))).toEqual(["Lê", "Lê", "001099012345"]);
  });

  it("carries a detected value to its other mentions, whichever of them is split (D11)", () => {
    expect(mask("passport B123\u00ad4567; B1234567").text).toBe("passport ⟦PASSPORT_1⟧; ⟦PASSPORT_2⟧");
    expect(mask("passport B1234567; B123\u00ad4567\u00ad").text).toBe("passport ⟦PASSPORT_1⟧; ⟦PASSPORT_2⟧\u00ad");
    // The label is only read with its U+200B as a space, the second mention only without its U+00AD.
    expect(mask("my\u200bpassport B1234567; B123\u00ad4567").text).toBe("my\u200bpassport ⟦PASSPORT_1⟧; ⟦PASSPORT_2⟧");
  });

  it("applies the rule sets to both readings (D7)", () => {
    const rules: Rule[] = [{ type: "exclusion", values: ["001099012345"] }];
    const excluding = createEngine({ ...config, ruleSets: [{ entities: ["VN_PERSONAL_ID"], rules }] }, { recognizers });
    expect(mask("001099\u00ad012345 001099\u00ad012346", excluding).text).toBe("001099\u00ad012345 ⟦VN_PERSONAL_ID_1⟧");
  });

  it("reaches a recognizer that folds the original itself, at the same length", () => {
    const seen: string[] = [];
    const own: Recognizer = {
      ...cccd,
      analyze: ({ original }, ctx) => {
        seen.push(original);
        return cccd.analyze({ original, folded: foldText(original, "digits") }, ctx);
      },
    };
    const text = "001099\u{e0001}012345";
    const { findings } = createEngine(config, { recognizers: [own] }).analyze(text);
    expect(findings.map((f) => [f.start, f.end])).toEqual([[0, text.length]]);
    expect(seen.map((s) => s.length)).toEqual([text.length, text.length]);
    expect(seen[0]).toBe(text);
  });

  it("keeps a finding that is nothing but format characters", () => {
    const own: Recognizer = { ...cccd, analyze: () => [span("VN_PERSONAL_ID", 1, 3)] };
    const { findings } = createEngine(config, { recognizers: [own] }).analyze("a\u200b\u00adb");
    expect(findings.map((f) => [f.start, f.end])).toEqual([[1, 3]]);
  });

  it("reads text without one only once", () => {
    let runs = 0;
    const counting: Recognizer = { ...cccd, analyze: () => (runs++, []) };
    createEngine(config, { recognizers: [counting] }).analyze("BN An Hoà\u0300, 001099012345");
    expect(runs).toBe(1);
  });

  it("withholds when a recognizer fails on the second reading only (D14)", () => {
    let runs = 0;
    const failing: Recognizer = {
      ...cccd,
      analyze: () => {
        if (runs++ > 0) throw new Error("001099012345");
        return [];
      },
    };
    const run = () => createEngine(config, { recognizers: [failing] }).analyze("a\u00adb");
    expect(run).toThrow(new WithheldError("recognizer t.cccd failed; withholding"));
  });
});

describe("anonymize — placeholders (D18)", () => {
  const engine = createEngine(config);
  const text =
    "Bệnh nhân Nguyễn Văn An, SĐT 0912 345 678. " +
    "Người bệnh NGUYEN VAN AN tái khám; Nguyễn Văn An đồng ý; glucose 5.4 mmol/L.";
  const knownValues = { PERSON: ["Nguyễn Văn An"], PHONE_NUMBER: ["0912 345 678"] };

  it("masks every mention and leaves everything else byte-identical", () => {
    const { findings } = engine.analyze(text, { knownValues });
    const { text: masked } = engine.anonymize(text, findings);
    expect(masked).toBe(
      "Bệnh nhân ⟦PERSON_1⟧, SĐT ⟦PHONE_NUMBER_1⟧. " +
        "Người bệnh ⟦PERSON_2⟧ tái khám; ⟦PERSON_1⟧ đồng ý; glucose 5.4 mmol/L.",
    );
  });

  it("numbers placeholders in order of first mention", () => {
    const { findings } = engine.analyze("An then Hoa then An", {
      knownValues: { PERSON: ["An", "Hoa"] },
    });
    expect(engine.anonymize("An then Hoa then An", findings).text).toBe(
      "⟦PERSON_1⟧ then ⟦PERSON_2⟧ then ⟦PERSON_1⟧",
    );
  });

  it("gives each surface form its own token, so restore is exact", () => {
    const { findings } = engine.analyze(text, { knownValues });
    const { map } = engine.anonymize(text, findings);
    expect(map).toEqual({
      "⟦PERSON_1⟧": "Nguyễn Văn An",
      "⟦PHONE_NUMBER_1⟧": "0912 345 678",
      "⟦PERSON_2⟧": "NGUYEN VAN AN",
    });
  });

  it("numbers each entity type independently", () => {
    const t = "A B";
    const { text: masked } = engine.anonymize(t, [span("PERSON", 0, 1), span("LOCATION", 2, 3)]);
    expect(masked).toBe("⟦PERSON_1⟧ ⟦LOCATION_1⟧");
  });

  it("reports counts per entity, and no text (D17)", () => {
    const { findings } = engine.analyze(text, { knownValues });
    const { report } = engine.anonymize(text, findings);
    expect(report).toEqual({ counts: { PERSON: 3, PHONE_NUMBER: 1 } });
  });

  it("returns the text unchanged with an empty map when there are no findings", () => {
    expect(engine.anonymize("nothing here", [])).toEqual({
      text: "nothing here",
      map: {},
      report: { counts: {} },
    });
  });

  it("masks caller-supplied spans too (D2)", () => {
    expect(engine.anonymize("call 115 now", [span("PHONE_NUMBER", 5, 8)]).text).toBe(
      "call ⟦PHONE_NUMBER_1⟧ now",
    );
  });
});

describe("anonymize — fail closed (D14)", () => {
  const engine = createEngine(config);

  it("withholds input that already contains a placeholder-shaped token", () => {
    expect(() => engine.anonymize("planted ⟦PERSON_1⟧", [])).toThrow(WithheldError);
  });

  it("withholds even when called twice in a row (no stale regex state)", () => {
    expect(() => engine.anonymize("a ⟦X_1⟧", [])).toThrow(WithheldError);
    expect(() => engine.anonymize("b ⟦X_1⟧", [])).toThrow(WithheldError);
    expect(engine.anonymize("clean", []).text).toBe("clean");
  });

  it("refuses to re-mask its own output (F3: no nested placeholders)", () => {
    const first = engine.anonymize("Hoa", [span("PERSON", 0, 3)]);
    expect(() => engine.anonymize(first.text, [span("PERSON", 0, first.text.length)])).toThrow(
      WithheldError,
    );
  });

  const invalid: [string, Span][] = [
    ["a fractional start", span("PERSON", 0.5, 3)],
    ["a fractional end", span("PERSON", 0, 2.5)],
    ["a negative start", span("PERSON", -1, 3)],
    ["an end past the text", span("PERSON", 0, 99)],
    ["an empty span", span("PERSON", 2, 2)],
    ["a reversed span", span("PERSON", 3, 1)],
  ];
  for (const [what, s] of invalid) {
    it(`withholds on ${what}`, () => {
      expect(() => engine.anonymize("short", [s])).toThrow(WithheldError);
    });
  }

  it("withholds a span whose entity id would make an unrestorable token", () => {
    for (const entity of ["person", "Person", "DATE-TIME", "1ID", "", "ID\u0000X"]) {
      expect(() => engine.anonymize("short", [span(entity, 0, 2)])).toThrow(WithheldError);
    }
    expect(() =>
      engine.anonymize("short", [{ ...span("X", 0, 2), entity: 7 as unknown as string }]),
    ).toThrow(WithheldError);
  });
});

describe("overlap resolution — union with deterministic tie-break (D10, F6, F11)", () => {
  const engine = createEngine(config);

  it("masks the union of overlapping spans, labelled by the highest score", () => {
    const text = "id 0912345678 end";
    const { text: masked } = engine.anonymize(text, [
      span("PHONE_NUMBER", 3, 13, 0.6),
      span("VN_PERSONAL_ID", 3, 13, 0.9),
      span("GENERIC_ID", 0, 5, 0.3),
    ]);
    expect(masked).toBe("⟦VN_PERSONAL_ID_1⟧ end");
  });

  it("chains overlaps into one region (no digits leak between them)", () => {
    const { text: masked, map } = engine.anonymize("0912 345 678", [
      span("PHONE_NUMBER", 0, 6, 0.5),
      span("PHONE_NUMBER", 5, 10, 0.5),
      span("PHONE_NUMBER", 9, 12, 0.5),
    ]);
    expect(masked).toBe("⟦PHONE_NUMBER_1⟧");
    expect(map["⟦PHONE_NUMBER_1⟧"]).toBe("0912 345 678");
  });

  it("keeps adjacent spans separate", () => {
    expect(engine.anonymize("AnHoa", [span("PERSON", 0, 2), span("PERSON", 2, 5)]).text).toBe(
      "⟦PERSON_1⟧⟦PERSON_2⟧",
    );
  });

  it("breaks score ties by length, then by start, then by entity id", () => {
    // equal scores: the longer span wins
    expect(
      engine.anonymize("abcdef", [span("SHORT", 0, 3, 0.5), span("LONGER", 1, 6, 0.5)]).text,
    ).toBe("⟦LONGER_1⟧");
    // equal score and length: the earlier start wins
    expect(
      engine.anonymize("abcdef", [span("LATER", 2, 6, 0.5), span("EARLIER", 0, 4, 0.5)]).text,
    ).toBe("⟦EARLIER_1⟧");
    // all equal: the alphabetically first entity id wins, whatever the input order
    for (const order of [
      ["C", "A", "B"],
      ["B", "C", "A"],
      ["A", "B", "C"],
    ]) {
      expect(engine.anonymize("abc", order.map((e) => span(e, 0, 3, 0.5))).text).toBe("⟦A_1⟧");
    }
  });

  it("tolerates exact duplicate spans", () => {
    expect(engine.anonymize("abc", [span("A", 0, 3), span("A", 0, 3)]).text).toBe("⟦A_1⟧");
  });
});

describe("restore — strict by default (D18)", () => {
  const engine = createEngine(config);

  it("restores exactly what anonymize replaced", () => {
    const text = "Bà Trần Thị Hoa, con trai anh Lê Văn Bình, SĐT 0905 111 222.";
    const { findings } = engine.analyze(text, {
      knownValues: { PERSON: ["Trần Thị Hoa", "Lê Văn Bình"], PHONE_NUMBER: ["0905 111 222"] },
    });
    const { text: masked, map } = engine.anonymize(text, findings);
    expect(masked).not.toMatch(/Hoa|Bình|0905/);
    expect(engine.restore(masked, map)).toBe(text);
  });

  it("restores tokens wherever the translation moved them", () => {
    const map = { "⟦PERSON_1⟧": "Trần Thị Hoa" };
    expect(engine.restore("Mrs ⟦PERSON_1⟧ was admitted. ⟦PERSON_1⟧ consented.", map)).toBe(
      "Mrs Trần Thị Hoa was admitted. Trần Thị Hoa consented.",
    );
  });

  it("throws on a placeholder that is not in the map", () => {
    expect(() => engine.restore("Hello ⟦PERSON_9⟧", {})).toThrow(RestoreError);
  });

  it("is strict when strict is set explicitly", () => {
    expect(() => engine.restore("Hello ⟦PERSON_9⟧", {}, { strict: true })).toThrow(RestoreError);
  });

  it("ignores inherited properties — only the map's own entries restore", () => {
    const map = Object.create({ "⟦PERSON_1⟧": "inherited" }) as Record<string, string>;
    expect(() => engine.restore("⟦PERSON_1⟧", map)).toThrow(RestoreError);
  });

  it("restores an empty value faithfully", () => {
    expect(engine.restore("[⟦X_1⟧]", { "⟦X_1⟧": "" })).toBe("[]");
  });

  it("non-strict restore leaves unknown placeholders untouched", () => {
    expect(engine.restore("Hello ⟦PERSON_9⟧", {}, { strict: false })).toBe("Hello ⟦PERSON_9⟧");
  });

  it("escapes restored values for HTML, so a value cannot become markup", () => {
    const map = { "⟦PERSON_1⟧": `</span><b onclick="x">Tom & 'Jerry'` };
    expect(engine.restore('<span translate="no">⟦PERSON_1⟧</span>', map, { format: "html" })).toBe(
      '<span translate="no">&lt;/span&gt;&lt;b onclick=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;</span>',
    );
  });

  it("escapes restored values for the inside of a JSON string", () => {
    const value = 'a "quoted" \\ back\nslash';
    const out = engine.restore('{"name":"⟦PERSON_1⟧","n":1}', { "⟦PERSON_1⟧": value }, { format: "json" });
    expect(JSON.parse(out)).toEqual({ name: value, n: 1 });
  });

  it("inserts values as they are for plain text, the default", () => {
    const map = { "⟦PERSON_1⟧": "<b>&" };
    expect(engine.restore("⟦PERSON_1⟧", map)).toBe("<b>&");
    expect(engine.restore("⟦PERSON_1⟧", map, { format: "text" })).toBe("<b>&");
  });

  it("refuses an unknown format instead of guessing", () => {
    expect(() => engine.restore("⟦PERSON_1⟧", { "⟦PERSON_1⟧": "x" }, { format: "xml" as never })).toThrow(RestoreError);
  });

  it("leaves text without placeholders unchanged", () => {
    expect(engine.restore("no tokens here", {})).toBe("no tokens here");
  });
});

describe("determinism (D1)", () => {
  it("same input and config give the same output, every time", () => {
    const text = "BN Trần Văn B, SĐT 0905 111 222, gặp lại Trần Văn B.";
    const knownValues = { PERSON: ["Trần Văn B"], PHONE_NUMBER: ["0905 111 222"] };
    const run = () => {
      const engine = createEngine(config);
      const { findings } = engine.analyze(text, { knownValues });
      return engine.anonymize(text, findings);
    };
    const first = run();
    for (let i = 0; i < 5; i++) expect(run()).toEqual(first);
  });
});

describe("analyze — a value written with JSON escapes is found as written (D4)", () => {
  const code: Recognizer = patternRecognizer({
    id: "t.code",
    entity: "PASSPORT",
    locales: ["*"],
    patterns: [{ name: "code", regex: "[a-z]\\d{7}(?!\\d)", score: 0.3 }],
    context: ["passport", "tel"],
    examples: { match: ["passport ⟪B1234567⟫"], noMatch: ["B1234567"] },
  });
  const engine = createEngine(config, { recognizers: [code] });
  const knownValues = { PERSON: ["Nguyễn Văn A", "Hoa Tran", "Đức"], PHONE_NUMBER: ["0912345678"] };
  const mask = (text: string, e = engine) => {
    const masked = e.anonymize(text, e.analyze(text, { knownValues }).findings);
    expect(e.restore(masked.text, masked.map)).toBe(text);
    return masked;
  };

  it("gives the escaped and the plain spelling a placeholder each, and restores both exactly", () => {
    const escaped = "Nguy\\u1ec5n V\\u0103n A";
    expect(mask(`{"name":"${escaped}"} Nguyễn Văn A {"name":"${escaped}"}`)).toMatchObject({
      text: '{"name":"⟦PERSON_1⟧"} ⟦PERSON_2⟧ {"name":"⟦PERSON_1⟧"}',
      map: { "⟦PERSON_1⟧": escaped, "⟦PERSON_2⟧": "Nguyễn Văn A" },
    });
  });

  for (const [name, text, masked] of [
    ["a line break before the value", "Patient:\\nHoa Tran", "Patient:\\n⟦PERSON_1⟧"],
    ["one after it", "Hoa Tran\\nPatient", "⟦PERSON_1⟧\\nPatient"],
    ["one inside it", "Hoa\\r\\nTran, 0912\\t345678", "⟦PERSON_1⟧, ⟦PHONE_NUMBER_1⟧"],
    ["an escape at either end of the value", "x \\u0110\\u1ee9\\u0063\\ty", "x ⟦PERSON_1⟧\\ty"],
    ["an escaped combining accent after the last letter", "Duc\\u0301!", "⟦PERSON_1⟧!"],
    ["an escaped emoji beside it", "\\ud83d\\ude00Hoa Tran\\ud83d\\ude00", "\\ud83d\\ude00⟦PERSON_1⟧\\ud83d\\ude00"],
    ["an escaped format character inside it", "\\nHo\\u200ba Tran\\u00ad", "\\n⟦PERSON_1⟧\\u00ad"],
    ["JSON inside a JSON string", '{\\"n\\":\\"\\\\u0110\\\\u1ee9c\\\\nHoa Tran\\"}', '{\\"n\\":\\"⟦PERSON_1⟧\\\\n⟦PERSON_2⟧\\"}'],
  ] as const) {
    it(`masks across ${name}`, () => {
      expect(mask(text).text).toBe(masked);
    });
  }

  it("keeps what only the reading as written finds", () => {
    // Decoded, "D:\\tel" is "D:", a tab and "el": the label, or the name itself, is gone.
    expect(mask("D:\\tel B1234567").text).toBe("D:\\tel ⟦PASSPORT_1⟧");
    const { findings } = engine.analyze("D:\\nam", { knownValues: { PERSON: ["Nam"] } });
    expect(findings.map((f) => [f.start, f.end])).toEqual([[3, 6]]);
  });

  it("carries a detected value to its other mentions, whichever reading finds it (D11)", () => {
    expect(mask("passport:\\nB1234567, B1234567").text).toBe("passport:\\n⟦PASSPORT_1⟧, ⟦PASSPORT_1⟧");
    // The label is only read as written, the second mention only decoded.
    expect(mask("D:\\tel B1234567,\\nB1234567").text).toBe("D:\\tel ⟦PASSPORT_1⟧,\\n⟦PASSPORT_1⟧");
  });

  it("does not carry over a finding that starts or ends inside an escape", () => {
    const vouched: Recognizer = {
      ...code,
      analyze: ({ original }) =>
        original.startsWith("\\")
          ? [[1, 5], [7, 11]].map(([start, end]) => ({ ...span("X", start!, end!), trace: [{ rule: "validator" }] }))
          : [],
    };
    // "nabc" and "def\\", as written: neither "abc" nor "def" was vouched for.
    const { findings } = createEngine(config, { recognizers: [vouched] }).analyze("\\nabc\\ndef\\n; abc; def");
    expect(findings.map((f) => [f.start, f.end])).toEqual([[1, 5], [7, 11]]);
  });

  it("reads text without an escape once, and finds what that one reading finds", () => {
    let runs = 0;
    const counting: Recognizer = { ...code, analyze: (views, ctx) => (runs++, code.analyze(views, ctx)) };
    const counted = createEngine(config, { recognizers: [counting] });
    for (const text of ["passport B1234567\nHoa Tran", 'C:\\Users\\Hoa Tran \\"B1234567\\" 1\\/2 \\u12g4 \\\\']) {
      runs = 0;
      const views = { original: text, folded: foldText(text) };
      const plain = [...matchKnownValues(views, knownValues), ...code.analyze(views, { locale: "und" })];
      expect(counted.analyze(text, { knownValues }).findings).toEqual(
        plain.filter((f) => f.score >= 0.5).sort((a, b) => a.start - b.start),
      );
      expect(runs).toBe(1);
    }
  });

  it("withholds when a recognizer fails, or points outside the decoded text, on that reading only (D14)", () => {
    const text = "a\\nb"; // four units as written, three decoded
    const only = (analyze: () => Span[]): Recognizer => ({
      ...code,
      analyze: ({ original }) => (original === text ? [] : analyze()),
    });
    const failing = only(() => { throw new Error("B1234567"); });
    const outside = only(() => [span("PASSPORT", 0, text.length)]);
    expect(() => createEngine(config, { recognizers: [failing] }).analyze(text)).toThrow(
      new WithheldError("recognizer t.code failed; withholding"),
    );
    expect(() => createEngine(config, { recognizers: [outside] }).analyze(text)).toThrow(
      new WithheldError("recognizer t.code returned an invalid span; withholding"),
    );
  });
});
