/**
 * The claims ledger, as tests.
 *
 * Every promise README.md and docs/ARCHITECTURE.md make is a test here,
 * named by the claim's id. A claim that is built ASSERTS its behaviour; a
 * claim that is not built yet is `it.todo`, named with the milestone that
 * delivers it — so `pnpm claims` prints exactly what determask does today
 * and what it only intends to. Promote a todo to a test in the same PR that
 * builds the feature; never delete one silently.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkExamples,
  ConfigError,
  createEngine,
  foldText,
  maskJson,
  patternRecognizer,
  restoreJson,
  RestoreError,
  WithheldError,
  type Recognizer,
  type Span,
} from "../src/index.js";
import { createStreamRestorer } from "../src/index.js";
import { keywordPrefilter } from "../src/ahoCorasick.js";
import { compileValues } from "../src/knownValues.js";
import type { Rule } from "../src/rules.js";
import * as core from "../src/index.js";
import * as json from "../src/json.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const config = { configVersion: 1 } as const;

function srcFiles(): string[] {
  const out: string[] = [];
  for (const pkg of readdirSync(join(ROOT, "packages"))) {
    const dir = join(ROOT, "packages", pkg, "src");
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (f.endsWith(".ts")) out.push(join(dir, f));
  }
  return out;
}

describe("README — the four first-class features", () => {
  it("R1 knownValues: matched case-, accent- and whitespace-insensitively", () => {
    const engine = createEngine(config);
    const text = "BN nguyen  van an; NGUYỄN VĂN AN";
    const { findings } = engine.analyze(text, { knownValues: { PERSON: ["Nguyễn Văn An"] } });
    expect(findings.map((f) => text.slice(f.start, f.end))).toEqual(["nguyen  van an", "NGUYỄN VĂN AN"]);
  });

  it("R2 knownValues: propagated across the whole document", () => {
    const engine = createEngine(config);
    const text = "Hoa. ".repeat(50);
    const { findings } = engine.analyze(text, { knownValues: { PERSON: ["Hoa"] } });
    expect(engine.anonymize(text, findings).text).not.toContain("Hoa");
  });

  it("R3 protect: values outside knownValues are never touched by the known-values layer", () => {
    const engine = createEngine(config);
    const text = "BP 120/80 mmHg, glucose 5.4 mmol/L, ICD E11.9, trace 4f9c2a1e-77d0-4c6b, v2.3.1";
    const { findings } = engine.analyze(text, { knownValues: { PERSON: ["Hoa"] } });
    expect(engine.anonymize(text, findings).text).toBe(text);
  });
  it.todo("R3 protect: a domain pack protects its values when pattern recognizers overlap them (M2, M8)");

  it("R4 withhold: a recognizer error withholds the text", () => {
    const broken: Recognizer = { id: "x", entities: ["X"], locales: ["*"], analyze: () => { throw new Error("boom"); } };
    expect(() => createEngine(config, { recognizers: [broken] }).analyze("anything")).toThrow(WithheldError);
  });
  it("R4 withhold: unsupported input (already placeholder-shaped) is withheld", () => {
    expect(() => createEngine(config).anonymize("⟦PERSON_1⟧ planted", [])).toThrow(WithheldError);
  });
  it.todo("R4 withhold: a residual-check hit on the masked output withholds the text (M2)");

  it.todo("R5 measured recall: each release publishes recall, FN per 100k tokens and over-masking (M5)");
});

describe("README — design paragraph", () => {
  it("R6 analyzer produces spans with scores and a rule trace", () => {
    const { findings } = createEngine(config).analyze("Hoa", { knownValues: { PERSON: ["Hoa"] } });
    expect(findings[0]).toMatchObject({ score: 1, recognizer: "core.known-values" });
    expect(findings[0]!.trace.length).toBeGreaterThan(0);
  });

  it("R7 anonymizer applies operators to ANY span list, including caller-supplied spans", () => {
    const s: Span = { entity: "PERSON", start: 0, end: 3, score: 1, recognizer: "human", trace: [] };
    expect(createEngine(config).anonymize("Hoa came", [s]).text).toBe("⟦PERSON_1⟧ came");
  });

  it("R8 offsets are UTF-16 code units of the ORIGINAL string, astral text included", () => {
    const text = "😀😀 Đức";
    const { findings } = createEngine(config).analyze(text, { knownValues: { PERSON: ["Duc"] } });
    expect(findings[0]).toMatchObject({ start: 5, end: 8 });
    expect(text.slice(5, 8)).toBe("Đức");
  });

  it("R9 the matching view folds width, diacritics and đ→d, and turns format characters into spaces", () => {
    const { findings } = createEngine(config).analyze("ĐỨC​HOÀ ０９１２", {
      knownValues: { PERSON: ["duc hoa"], PHONE_NUMBER: ["0912"] },
    });
    expect(findings.map((f) => f.entity)).toEqual(["PERSON", "PHONE_NUMBER"]);
  });
  it("R9 a format character inside a value does not hide it: such text is read again with them folded to nothing", () => {
    const text = "BN Ngu\u200byễn, 0912\u00ad345678";
    const { findings } = createEngine(config).analyze(text, {
      knownValues: { PERSON: ["Nguyen"], PHONE_NUMBER: ["0912345678"] },
    });
    expect(findings.map((f) => text.slice(f.start, f.end))).toEqual(["Ngu\u200byễn", "0912\u00ad345678"]);
  });
  it("R9 a value written with JSON escapes is masked as written: such text is read again with them decoded", async () => {
    const { corePack } = await import("@platno/determask-pack-core");
    const engine = createEngine(config, { packs: [corePack] });
    const mask = (text: string, name: string) => {
      const masked = engine.anonymize(text, engine.analyze(text, { knownValues: { PERSON: [name] } }).findings);
      expect(engine.restore(masked.text, masked.map)).toBe(text);
      return masked;
    };
    const { text, map } = mask('{"name":"Nguy\\u1ec5n V\\u0103n A"} Nguyễn Văn A', "Nguyễn Văn A");
    expect(text).toBe('{"name":"⟦PERSON_1⟧"} ⟦PERSON_2⟧');
    expect(map).toEqual({ "⟦PERSON_1⟧": "Nguy\\u1ec5n V\\u0103n A", "⟦PERSON_2⟧": "Nguyễn Văn A" });
    // The "n" of "\\n" is not a letter of the name, nor of the IBAN.
    expect(mask("Patient:\\nHoa Tran", "Hoa Tran").text).toBe("Patient:\\n⟦PERSON_1⟧");
    expect(mask("Refund to:\\nDE89 3704 0044 0532 0130 00\\tEUR", "Hoa Tran").text).toBe("Refund to:\\n⟦IBAN_CODE_1⟧\\tEUR");
  });
  it("R9 JSON is best parsed before masking, as the README says: the escaped and the plain spelling then share one placeholder", () => {
    expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain("maskJson(engine, JSON.parse(line))");
    const engine = createEngine(config);
    const knownValues = { PERSON: ["Nguyễn Văn A"] };
    const line = '{"name":"Nguy\\u1ec5n V\\u0103n A","note":"Nguyễn Văn A"}';
    expect(maskJson(engine, JSON.parse(line), { knownValues }).value).toEqual({ name: "⟦PERSON_1⟧", note: "⟦PERSON_1⟧" });
    // The safety net, for a line masked as it is.
    const raw = engine.anonymize(line, engine.analyze(line, { knownValues }).findings);
    expect(raw.text).toBe('{"name":"⟦PERSON_1⟧","note":"⟦PERSON_2⟧"}');
  });
  it("R9 every Unicode decimal digit folds to ASCII, and Cyrillic folds to Latin", () => {
    const { findings } = createEngine(config).analyze("هاتف ٠٩١٢٣٤٥٦٧٨ — Петар Петровић", {
      knownValues: { PHONE_NUMBER: ["0912345678"], PERSON: ["Petar Petrović"] },
    });
    expect(findings.map((f) => f.entity)).toEqual(["PHONE_NUMBER", "PERSON"]);
  });
  it("R9 a digit/punctuation view feeds numeric PATTERN recognizers, not only known values", () => {
    const phone = patternRecognizer({
      id: "claims.phone",
      entity: "PHONE_NUMBER",
      locales: ["*"],
      patterns: [{ name: "phone", regex: "(?<!\\d)0\\d{3}-?\\d{3}-?\\d{3}(?!\\d)", score: 1 }],
      examples: { match: ["⟪0912-345-678⟫"], noMatch: ["0912"] },
    });
    const onDigits: Recognizer = {
      ...phone,
      analyze: ({ original }, ctx) => phone.analyze({ original, folded: foldText(original, "digits") }, ctx),
    };
    const engine = createEngine(config, { recognizers: [onDigits] });
    const text = "😀 Giường 12 0912 345 678; 0913.345.678; 0914 – 345 – 678; (0915) 345-678.";
    const { findings } = engine.analyze(text);
    expect(findings.map((f) => text.slice(f.start, f.end))).toEqual([
      "0912 345 678",
      "0913.345.678",
      "0914 – 345 – 678",
      "0915) 345-678",
    ]);
  });

  it("R10 built-in patterns are ReDoS-safe: static lint plus the n-vs-4n timing gate on real patterns", async () => {
    // What the gates refuse is in redos.test.ts; here, every pattern we ship passes both.
    const patterns: string[] = [];
    for (const pkg of readdirSync(join(ROOT, "packages")).filter((name) => name.startsWith("pack-"))) {
      const exported = Object.values((await import(join(ROOT, "packages", pkg, "src", "index.ts"))) as object);
      const recognizers = exported.flatMap((v: { recognizers?: Recognizer[] }) => v?.recognizers ?? []);
      expect(recognizers.length, pkg).toBeGreaterThan(0);
      for (const { id, patterns: own = [] } of recognizers) {
        expect(own.length, id).toBeGreaterThan(0); // a recognizer that hides its patterns escapes the gates
        patterns.push(...own.map((p) => p.regex));
      }
    }
    for (const gate of ["redos-lint", "redos-timing"]) {
      const run = spawnSync(process.execPath, [join(ROOT, "scripts", `${gate}.mjs`), ...patterns], { encoding: "utf8" });
      expect(run.stderr).toBe("");
      expect(run.stdout).toBe(`${gate}: ${patterns.length} pattern(s) checked, 0 failed\n`);
      expect(run.status).toBe(0);
    }
  }, 120_000);
  it.todo("R11 user-supplied patterns run on a linear-time engine (re2js) (M1)");

  it("R12 locale packs plug in and serve only their locales — and a locale none is made for runs them all", () => {
    const vi: Recognizer = { id: "vi.x", entities: ["X"], locales: ["vi-VN"], analyze: () => [{ entity: "X", start: 0, end: 1, score: 1, recognizer: "vi.x", trace: [] }] };
    const sr: Recognizer = { id: "sr.y", entities: ["Y"], locales: ["sr-RS"], analyze: () => [] };
    const engine = createEngine(config, { packs: [{ id: "pack-test", locales: ["vi-VN"], recognizers: [vi] }], recognizers: [sr] });
    expect(engine.analyze("x", { locale: "vi-VN" }).findings).toHaveLength(1);
    expect(engine.analyze("x", { locale: "sr-RS" }).findings).toHaveLength(0);
    expect(engine.analyze("x", { locale: "hr-HR" }).findings).toHaveLength(1); // unknown: never drop recall
  });
  it.todo("R12 every locale pack ships recognizers whose embedded examples pass — pack-core, pack-vi, pack-sr, pack-sg one PR each; en-US M4");

  it("R13 restore is strict: an unknown placeholder is an error, never a guess", () => {
    expect(() => createEngine(config).restore("⟦PERSON_7⟧", {})).toThrow(RestoreError);
  });
  it("R13 restore escapes each value for the text it goes back into (html, json)", () => {
    const engine = createEngine(config);
    expect(engine.restore("<p>⟦PERSON_1⟧</p>", { "⟦PERSON_1⟧": "<b>" }, { format: "html" })).toBe("<p>&lt;b&gt;</p>");
  });
  it.todo("R13 restore detects ALTERED or MISSING placeholders after translation (post-MT validator, M3)");

  it.todo("R14 operators beyond placeholder: mask, hash, encrypt, fpe, surrogate, dateShift, generalize (M6)");
  it.todo("R15 MT lane: <span translate=\"no\"> wrapping, HTML escaping, post-MT validation (M3)");
});

describe("ARCHITECTURE — decisions", () => {
  it("D1 core is pure JS with no runtime dependencies", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "packages/core/package.json"), "utf8")) as Record<string, unknown>;
    expect(pkg["dependencies"] ?? {}).toEqual({});
  });
  it("D1 no network calls and no dynamic code in any package source", () => {
    for (const file of srcFiles()) {
      const src = readFileSync(file, "utf8");
      for (const banned of [/\bfetch\s*\(/, /XMLHttpRequest/, /node:(http|https|net|dgram)/, /\beval\s*\(/, /new Function\s*\(/, /\bimport\s*\(/]) {
        expect(src, `${file} matches ${banned}`).not.toMatch(banned);
      }
    }
  });
  it("D1 the built package is smoke-tested on Node, Bun and Deno in CI", () => {
    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(existsSync(join(ROOT, "scripts/smoke.mjs"))).toBe(true);
    expect(ci).toContain("pnpm smoke");
    expect(ci).toContain("bun scripts/smoke.mjs");
    expect(ci).toContain("deno run --allow-read scripts/smoke.mjs");
  });
  it("D1 identical output on Node, Bun and in a headless browser, over the core fixtures", { timeout: 120_000 }, () => {
    // Runs the built core, so it needs `pnpm build` first. runtimes.test.ts proves the gate can fail.
    const gate = spawnSync("node", [join(ROOT, "scripts/runtime-parity.mjs")], { encoding: "utf8" });
    expect(gate.status, gate.stderr).toBe(0);
    expect(gate.stdout).toContain("identical on node, bun, chromium");
    expect(readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8")).toContain("pnpm parity");
  });

  it("D2 the analyzer/anonymizer split: analyze returns spans, anonymize takes any spans", () => {
    const engine = createEngine(config);
    const { findings } = engine.analyze("Hoa", { knownValues: { PERSON: ["Hoa"] } });
    expect(engine.anonymize("Hoa", findings).text).toBe("⟦PERSON_1⟧");
  });

  it("D3 offsets are UTF-16 of the original (see R8)", () => {
    const text = "𠀀 Hoa";
    const { findings } = createEngine(config).analyze(text, { knownValues: { PERSON: ["Hoa"] } });
    expect(text.slice(findings[0]!.start, findings[0]!.end)).toBe("Hoa");
  });

  it("D5/F5 Unicode boundaries, not ASCII \\b — and a label glued to a number does not hide it", () => {
    const engine = createEngine(config);
    expect(engine.analyze("Hoàng Hoa", { knownValues: { PERSON: ["Hoa"] } }).findings).toHaveLength(1); // not inside "Hoàng"
    expect(engine.analyze("CCCD001099012345", { knownValues: { VN_PERSONAL_ID: ["001099012345"] } }).findings).toHaveLength(1);
  });

  it("D5/F5 in scripts written without spaces, a known name glued to a particle or honorific is masked, and restored byte for byte", () => {
    const engine = createEngine(config);
    const cases: [string, string][] = [
      ["田中太郎さんは本日来院しました。", "田中太郎"],
      ["김민수님이 오늘 방문했습니다.", "김민수"],
      ["患者张伟今天来院。", "张伟"],
      ["คุณสมชายมาโรงพยาบาลวันนี้", "สมชาย"],
    ];
    for (const [text, name] of cases) {
      const { findings } = engine.analyze(text, { knownValues: { PERSON: [name] } });
      const masked = engine.anonymize(text, findings);
      expect(masked.text, text).not.toContain(name);
      expect(engine.restore(masked.text, masked.map)).toBe(text);
    }
    expect(engine.analyze("Banana", { knownValues: { PERSON: ["Ana"] } }).findings).toEqual([]);
  });

  it("D6 dictionaries and known values match through a code-point Aho-Corasick automaton", () => {
    // Combining marks, astral characters and Vietnamese diacritics, in original offsets.
    const text = "😀 Tra\u0302\u0300n Thi\u0323 Hoa\u0300, 𠀀𠀁 và ĐỖ AN";
    const names = ["Trần Thị Hoà", "𠀀𠀁", "Đỗ An"];
    const surfaces = ["Tra\u0302\u0300n Thi\u0323 Hoa\u0300", "𠀀𠀁", "ĐỖ AN"];
    const { findings } = createEngine(config).analyze(text, { knownValues: { PERSON: names } });
    expect(findings.map((f) => text.slice(f.start, f.end))).toEqual(surfaces);
    // A dictionary is compiled once and finds the same offsets, text after text.
    const dictionary = compileValues(names);
    for (const original of [text, `x ${text}`]) {
      const matches = dictionary({ original, folded: foldText(original) });
      expect(matches.map((m) => original.slice(m.start, m.end))).toEqual(surfaces);
    }
    // By code point: half of a surrogate pair is not an occurrence.
    expect(createEngine(config).analyze("😀", { knownValues: { X: ["\ud83d"] } }).findings).toEqual([]);
    // The keyword prefilter selects only what the text can concern.
    expect([...keywordPrefilter([["CCCD"], ["hộ chiếu"], []])(foldText("Số HỘ CHIẾU: …").text)].sort()).toEqual([1, 2]);
  });
  it.todo("D6 the engine runs only the context-gated recognizers the keyword prefilter picks (M1)");
  const code = (over: Record<string, unknown> = {}) =>
    patternRecognizer({
      id: "claims.code",
      entity: "TEST_CODE",
      locales: ["*"],
      patterns: [{ name: "code", regex: "ab\\d{3}", score: 0.3 }],
      context: ["code"],
      antiContext: ["invoice"],
      examples: { match: ["code ⟪ab123⟫"], noMatch: ["ab123"] },
      ...over,
    });
  const scores = (r: Recognizer, text: string) =>
    createEngine(config, { recognizers: [r] }).analyze(text).findings.map((f) => f.score);

  it("D7 scores: pattern score → validator → context boost → threshold (default 0.5)", () => {
    expect(scores(code(), "ab123")).toEqual([]); // 0.3 < 0.5
    expect(scores(code(), "code ab123")[0]).toBeCloseTo(0.65); // + context
    expect(scores(code({ validate: () => ({ score: 0.9 }) }), "ab123")).toEqual([0.9]); // regraded
    expect(scores(code({ validate: () => false }), "code ab123")).toEqual([]); // rejected
  });
  it("D7 ordered rule sets (hotword, exclusion, adjustment) clamped at each step, Google-style", () => {
    const sure = code({ patterns: [{ name: "code", regex: "ab\\d{3}", score: 1 }] });
    const ruled = (text: string, ...rules: Rule[]) =>
      createEngine({ ...config, ruleSets: [{ entities: ["TEST_CODE"], rules }] }, { recognizers: [sure] })
        .analyze(text)
        .findings.map((f) => f.score);
    const up: Rule = { type: "adjustment", levels: 1 };
    const down: Rule = { type: "adjustment", levels: -1 };
    expect(ruled("ab123", up, down)).toEqual([0.75]); // VERY_LIKELY +1 -1 is LIKELY: clamped at each step
    expect(ruled("ab123", down, up)).toEqual([1]); // the order changes the result
    expect(ruled("lot ab123", up, { type: "hotword", words: ["lot"], levels: -2 })).toEqual([0.5]);
    expect(ruled("ab123 ab456", { type: "exclusion", values: ["AB123"] }, up)).toEqual([1]); // ab123 dropped for good
  });

  it("D8 context matches whole words; negative words count only before the value, and only when they are the nearest label; windows stop at the nearest number", () => {
    expect(scores(code(), "barcode ab123")).toEqual([]); // not a whole word
    expect(scores(code(), "code invoice ab123")).toEqual([]); // anti-context before, nearest
    expect(scores(code(), "invoice code ab123")).toHaveLength(1); // the value's own label is nearer
    expect(scores(code(), "code ab123 invoice")).toHaveLength(1); // anti-context after: ignored
    expect(scores(code(), "code 42 ab123")).toEqual([]); // window stops at 42
  });

  it("D9 a validator that throws counts as a pass — the candidate is masked", () => {
    const throwing = code({ validate: () => { throw new Error("x"); } });
    expect(scores(throwing, "ab123")).toEqual([1]);
  });

  it("D10 overlaps resolve as union with a deterministic tie-break", () => {
    const s = (entity: string, start: number, end: number, score: number): Span => ({ entity, start, end, score, recognizer: "t", trace: [] });
    const out = createEngine(config).anonymize("0912345678", [s("PHONE_NUMBER", 0, 6, 0.5), s("VN_PERSONAL_ID", 4, 10, 0.9)]);
    expect(out.text).toBe("⟦VN_PERSONAL_ID_1⟧");
  });
  it("D10 same-type duplicates are removed in the analyzer", () => {
    const twice: Recognizer = { id: "dup", entities: ["X"], locales: ["*"], analyze: () => [
      { entity: "X", start: 0, end: 1, score: 0.6, recognizer: "dup", trace: [] },
      { entity: "X", start: 0, end: 1, score: 0.8, recognizer: "dup", trace: [] },
    ] };
    expect(createEngine(config, { recognizers: [twice] }).analyze("x").findings.map((f) => f.score)).toEqual([0.8]);
  });
  it("D10 alternative overlap strategies: merge-contained, trim, ordered, chosen per rule set", () => {
    const s = (entity: string, start: number, end: number, score: number): Span => ({ entity, start, end, score, recognizer: "t", trace: [] });
    const reports: Recognizer = { id: "t", entities: ["A", "B", "C"], locales: ["*"], analyze: () => [] };
    // B is nested in A; C overlaps A's end.
    const mask = (overlap: "merge-contained" | "trim" | "ordered") => {
      const engine = createEngine({ configVersion: 1, ruleSets: [{ entities: ["A", "B", "C"], overlap }] }, { recognizers: [reports] });
      const { text, map } = engine.anonymize("0123456789", [s("A", 0, 7, 0.6), s("B", 2, 4, 0.9), s("C", 5, 10, 0.7)]);
      return [text, ...Object.values(map)];
    };
    expect(mask("merge-contained")).toEqual(["⟦A_1⟧⟦C_1⟧", "01234", "56789"]);
    expect(mask("trim")).toEqual(["⟦A_1⟧⟦B_1⟧⟦A_2⟧⟦C_1⟧", "01", "23", "4", "56789"]);
    expect(mask("ordered")).toEqual(["⟦A_1⟧⟦C_1⟧", "0123456", "789"]);
  });

  it("D11 knownValues are first-class per-call input; numbers match whatever their grouping", () => {
    const engine = createEngine(config);
    expect(engine.analyze("An", { knownValues: { PERSON: ["An"] } }).findings).toHaveLength(1);
    expect(engine.analyze("SĐT 0912.345.678", { knownValues: { PHONE_NUMBER: ["0912345678"] } }).findings).toHaveLength(1);
  });
  it("D11 a value detected once — and vouched for by a validator or context — is masked everywhere in the document", () => {
    const labelled = patternRecognizer({
      id: "claims.labelled",
      entity: "LABELLED_ID",
      locales: ["*"],
      patterns: [{ name: "nine", regex: "(?<!\\d)\\d{9}(?!\\d)", score: 0.2 }],
      context: ["cmnd"],
      contextBoost: 0.4,
      examples: { match: ["cmnd ⟪012345678⟫"], noMatch: ["012345678"] },
    });
    const text = "CMND 012345678; later: 012345678";
    const engine = createEngine(config, { recognizers: [labelled] });
    expect(engine.anonymize(text, engine.analyze(text).findings).text).toBe("CMND ⟦LABELLED_ID_1⟧; later: ⟦LABELLED_ID_1⟧");
    // maskJson: the document is the whole value, every string of it.
    expect(maskJson(engine, ["later: 012345678", "CMND 012345678"]).value).toEqual(["later: ⟦LABELLED_ID_1⟧", "CMND ⟦LABELLED_ID_1⟧"]);
  });

  it.todo("D12 protected layer per domain pack: clinical, logs, support (M2, M8)");
  it.todo("D13 default-deny residual mode per field (M8)");

  it("D14 fail closed: invalid spans and recognizer failures withhold", () => {
    const engine = createEngine(config);
    expect(() => engine.anonymize("abc", [{ entity: "X", start: 0, end: 9, score: 1, recognizer: "t", trace: [] }])).toThrow(WithheldError);
  });

  it("D15 locale precedence: an unknown locale runs every recognizer rather than dropping recall", () => {
    const sr: Recognizer = { id: "sr.x", entities: ["X"], locales: ["sr-RS"], analyze: () => [{ entity: "X", start: 0, end: 1, score: 1, recognizer: "sr.x", trace: [] }] };
    expect(createEngine(config, { recognizers: [sr] }).analyze("x").findings).toHaveLength(1);
  });
  it("D15/D14 a locale or entity the config declares, but nothing loaded serves, refuses to load", () => {
    const core: Recognizer = { id: "core.x", entities: ["X"], locales: ["*"], analyze: () => [] };
    expect(() => createEngine({ configVersion: 1, locales: { primary: "en-SG" } }, { recognizers: [core] })).toThrow(ConfigError);
    expect(() => createEngine({ configVersion: 1, thresholds: { perEntity: { SG_NRIC_FIN: 0.6 } } }, { recognizers: [core] })).toThrow(ConfigError);
  });
  it.todo("D16 data packs versioned separately with valid_from/valid_to and provenance (M7)");

  it("D17 findings carry no text, and errors never quote the input", () => {
    const text = "Nguyễn Văn An";
    const { findings } = createEngine(config).analyze(text, { knownValues: { PERSON: [text] } });
    expect(JSON.stringify(findings)).not.toContain("Nguy");
    const leaky: Recognizer = { id: "leak", entities: ["X"], locales: ["*"], analyze: (v) => { throw new Error(v.original); } };
    try {
      createEngine(config, { recognizers: [leaky] }).analyze(text);
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain("Nguy");
    }
  });

  it("D18 placeholders are typed and numbered, never derived from the value", () => {
    const engine = createEngine(config);
    const a = engine.anonymize("Hoa", [{ entity: "PERSON", start: 0, end: 3, score: 1, recognizer: "t", trace: [] }]);
    const b = engine.anonymize("Lan", [{ entity: "PERSON", start: 0, end: 3, score: 1, recognizer: "t", trace: [] }]);
    expect(a.text).toBe(b.text); // the token says nothing about the value it hides
  });
  it("D18 restore accepts only ids present in the map, and placeholder-like input is rejected", () => {
    const engine = createEngine(config);
    expect(() => engine.restore("⟦PERSON_2⟧", { "⟦PERSON_1⟧": "Hoa" })).toThrow(RestoreError);
    expect(() => engine.anonymize("⟦PERSON_1⟧", [])).toThrow(WithheldError);
  });
  it.todo("D18 the map can be sealed with AES-256-GCM, header bound as authenticated data (M3)");
  it.todo("D19 keyed crypto from @noble: HMAC/HKDF, AES-SIV, FF1 with a 10^6 domain floor (M6)");

  it("D20 unknown config keys refuse to load, at every level", () => {
    expect(() => createEngine({ configVersion: 1, tresholds: {} } as never)).toThrow(ConfigError);
    expect(() => createEngine({ configVersion: 1, locales: { primary: "vi-VN", fallbak: "en" } } as never)).toThrow(ConfigError);
  });
  it("D20 every pattern recognizer embeds match and noMatch examples, and checkExamples runs them", () => {
    expect(() => code({ examples: { match: [], noMatch: [] } })).toThrow(ConfigError);
    expect(checkExamples(code())).toEqual([]);
  });
  it("D20 a published JSON Schema states every default", async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "packages/core/package.json"), "utf8")) as Record<string, unknown>;
    expect(pkg["files"]).toContain("determask.schema.json");
    expect(pkg["exports"]).toHaveProperty(["./determask.schema.json"], "./determask.schema.json");

    // Generated again from the code under test: a default, key or type changed
    // in the code but not in the published file fails here (`pnpm schema`).
    const generator = new URL("../../../scripts/schema.mjs", import.meta.url).href;
    const { buildSchema } = (await import(generator)) as { buildSchema: (code: object) => unknown };
    const published: unknown = JSON.parse(readFileSync(join(ROOT, "packages/core/determask.schema.json"), "utf8"));
    expect(published).toEqual(buildSchema({ ...core, ...json }));
    expect(published).toHaveProperty("properties.thresholds.properties.default.default", core.DEFAULT_THRESHOLD);
  });

  it("D21 licence, notice, third-party notices, DCO and security policy are in the repository", () => {
    for (const f of ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md", "CONTRIBUTING.md", "SECURITY.md"]) {
      expect(existsSync(join(ROOT, f)), f).toBe(true);
    }
    expect(readFileSync(join(ROOT, "LICENSE"), "utf8")).toContain("Apache License");
    expect(readFileSync(join(ROOT, "CONTRIBUTING.md"), "utf8")).toContain("Signed-off-by");
  });
});

describe("ARCHITECTURE — failures the design must not repeat", () => {
  it("F2 bare numbers are not PII by themselves (nothing is guessed from shape alone)", () => {
    const text = "Invoice 0312345678, qty 1000000, ts 1732521600, MRN 4829301";
    expect(createEngine(config).analyze(text).findings).toEqual([]);
  });
  it("F3 output is never re-scanned into nested placeholders", () => {
    const engine = createEngine(config);
    const once = engine.anonymize("Hoa", [{ entity: "PERSON", start: 0, end: 3, score: 1, recognizer: "t", trace: [] }]);
    expect(() => engine.anonymize(once.text, [])).toThrow(WithheldError);
  });
  it("F6 partial masks never leak digits: overlapping spans are masked as one union", () => {
    const s = (start: number, end: number): Span => ({ entity: "PHONE_NUMBER", start, end, score: 0.5, recognizer: "t", trace: [] });
    const out = createEngine(config).anonymize("0912 345 678", [s(0, 8), s(5, 12)]);
    expect(out.text).toBe("⟦PHONE_NUMBER_1⟧"); // not "⟦PHONE_NUMBER_1⟧ 678" or similar
  });
  it("F11 tie-breaks are deterministic, whatever order the spans arrive in", () => {
    const s = (entity: string): Span => ({ entity, start: 0, end: 3, score: 0.5, recognizer: "t", trace: [] });
    const engine = createEngine(config);
    expect(engine.anonymize("abc", [s("B"), s("A")]).text).toBe(engine.anonymize("abc", [s("A"), s("B")]).text);
  });
  it("F12 masking replaces the whole span, non-ASCII letters included", () => {
    const out = createEngine(config).anonymize("Nguyễn", [{ entity: "PERSON", start: 0, end: 6, score: 1, recognizer: "t", trace: [] }]);
    expect(out.text).toBe("⟦PERSON_1⟧");
  });
  it("F13 configuration has no silent defaults for typos", () => {
    expect(() => createEngine({ configVersion: 1, onError: "emit" } as never)).toThrow(ConfigError);
  });
  it.todo("F14 an unknown validator name is a config-load error (M2)");
  it("F15 locale coupling never silently drops recall (see D15)", () => {
    const vi: Recognizer = { id: "vi.y", entities: ["Y"], locales: ["vi"], analyze: () => [{ entity: "Y", start: 0, end: 1, score: 1, recognizer: "vi.y", trace: [] }] };
    expect(createEngine(config, { recognizers: [vi] }).analyze("y", { locale: "vi-VN" }).findings).toHaveLength(1);
  });
  it.todo("F16 names need context, known values or adjacent evidence — capitalisation alone never counts (M2)");
});

describe("README — streaming restore", () => {
  it("restores a stream split inside placeholders through the README's TransformStream", async () => {
    const engine = createEngine({ configVersion: 1 });
    const text = "Bệnh nhân Nguyễn Văn An, SĐT 0912 345 678.";
    const { findings } = engine.analyze(text, {
      knownValues: { PERSON: ["Nguyễn Văn An"], PHONE_NUMBER: ["0912 345 678"] },
    });
    const { text: masked, map } = engine.anonymize(text, findings);
    const restorer = createStreamRestorer(engine, map);
    const restoring = new TransformStream<string, string>({
      transform: (chunk, out) => out.enqueue(restorer.push(chunk)),
      flush: (out) => out.enqueue(restorer.end()),
    });
    const chunks = masked.match(/.{1,5}/gsu) as string[]; // every placeholder is split
    let out = "";
    for await (const piece of ReadableStream.from(chunks).pipeThrough(restoring)) out += piece;
    expect(out).toBe(text);
  });
});

describe("README — the API sketch runs exactly as documented", () => {
  it("masks, then restores, the README example byte for byte", () => {
    const engine = createEngine({ configVersion: 1 });
    const text = "Bệnh nhân Nguyễn Văn An, SĐT 0912 345 678. Tái khám: nguyen van an.";
    const { findings } = engine.analyze(text, {
      locale: "vi-VN",
      knownValues: { PERSON: ["Nguyễn Văn An"], PHONE_NUMBER: ["0912 345 678"] },
    });
    const { text: masked, map } = engine.anonymize(text, findings);
    expect(masked).toBe("Bệnh nhân ⟦PERSON_1⟧, SĐT ⟦PHONE_NUMBER_1⟧. Tái khám: ⟦PERSON_2⟧.");
    expect(engine.restore(masked, map, { strict: true })).toBe(text);
  });

  it("masks structured data with one map, as the maskJson example shows", async () => {
    // The README example loads pack-core; a core test imports it only here.
    const { corePack } = await import("@platno/determask-pack-core");
    const logs = createEngine({ configVersion: 1 }, { packs: [corePack] });
    const input = { user: { email: "an@example.vn" }, note: "mail an@example.vn" };
    const { value, map } = maskJson(logs, input);
    expect(value).toEqual({ user: { email: "⟦EMAIL_ADDRESS_1⟧" }, note: "mail ⟦EMAIL_ADDRESS_1⟧" });
    expect(restoreJson(logs, value, map)).toEqual(input);
  });
});
