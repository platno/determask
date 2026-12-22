import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, type Pack } from "../src/index.js";
import { compilePattern, GATED_PATTERNS, linearPattern, nativePattern } from "../src/re2.js";

const found = (p: ReturnType<typeof compilePattern>, text: string) => [...p.findAll(text)].map(([s, e]) => text.slice(s, e));

describe("which engine runs a pattern (R11)", () => {
  it("the native list is exactly the patterns of the packs, which the ReDoS gate checks", async () => {
    const packages = new URL("../../", import.meta.url);
    const inPacks = new Set<string>();
    const names = readdirSync(packages).filter((d) => d.startsWith("pack-"));
    for (const name of names) {
      const mod = (await import(new URL(`${name}/src/index.ts`, packages).href)) as Record<string, unknown>;
      const packs = Object.values(mod).filter((v): v is Pack => Array.isArray((v as Pack | undefined)?.recognizers));
      expect(packs, name).toHaveLength(1);
      for (const r of packs[0]!.recognizers) for (const p of r.patterns ?? []) inPacks.add(p.regex);
    }
    expect([...GATED_PATTERNS].sort()).toEqual([...inPacks].sort());
  });

  it("runs a gated pattern natively and anything else on re2js", () => {
    for (const regex of GATED_PATTERNS) expect(compilePattern(regex).engine, regex).toBe("native");
    expect(compilePattern("(?<!\\d)\\d{9}(?!\\d)").engine).toBe("native");
    expect(compilePattern("(?<!\\d)\\d{8}(?!\\d)").engine).toBe("re2"); // one digit off the list
  });
});

describe("linearPattern", () => {
  it("refuses what re2js cannot run, instead of falling back to a backtracking engine", () => {
    for (const regex of ["a(?=b)", "(a)\\1", "a{1001}", "(?:a|b)(?!\\d)"]) {
      expect(() => linearPattern(regex), regex).toThrow(ConfigError);
      expect(() => linearPattern(regex), regex).toThrow(/not supported by the linear-time engine/);
    }
  });

  it("refuses what is not JavaScript syntax, even where RE2 would accept it", () => {
    for (const regex of ["(", "\\Aab", "(?P<n>a)"]) {
      expect(() => linearPattern(regex), regex).toThrow("invalid regex");
    }
  });

  it("knows a pattern that matches the empty string", () => {
    expect(linearPattern("\\d*").matchesEmpty).toBe(true);
    expect(linearPattern("\\d*(?!\\d)").matchesEmpty).toBe(true);
    expect(linearPattern("\\d+").matchesEmpty).toBe(false);
    expect(nativePattern("\\d*").matchesEmpty).toBe(true);
    expect(nativePattern("\\d+").matchesEmpty).toBe(false);
  });

  it("skips empty matches, over astral characters and at the end of the text", () => {
    for (const compile of [linearPattern, nativePattern]) {
      expect(found(compile("ab|\\b|(?<=😀)"), "😀ab 😀😀 c"), compile.name).toEqual(["ab"]);
      // The empty match is just before the emoji; resuming inside it would report half a character.
      expect(found(compile("\\b|."), "a😀b"), compile.name).toEqual([]);
    }
  });

  it("a digit guard at the end does not consume the character it looks at", () => {
    expect(found(linearPattern("(?<!\\d)\\d{2}(?!\\d)"), "12 34a56😀78\n901")).toEqual(["12", "34", "56", "78"]);
    expect(found(linearPattern("-\\d(?!\\d)"), "-1-2-34-5")).toEqual(["-1", "-2", "-5"]);
  });

  it("gives the native engine's offsets on 24,000 seeded random texts, astral characters included", () => {
    let seed = 20261222;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 16) % n;
    };
    const alphabet = ["1", "2", "0", "a", "b", " ", "-", ".", "\n", "\u00a0", "\u2028", "é", "漢", "😀", "𠀀"];
    const patterns = [
      "(?<!\\d)\\d{2,3}(?!\\d)", "\\d+?(?!\\d)", "\\d ?\\d{2}(?!\\d)", "(?<=😀)\\d+", "\\b(?!\\d)", "[^\\s]+",
      "a\\s+b", ".1", "\\p{L}+", "[😀𠀀]\\d", "(?<n>[ab]+)-?", "a+b?|\\d-",
    ];
    let matches = 0;
    for (const regex of patterns) {
      const linear = linearPattern(regex);
      const native = nativePattern(regex);
      for (let i = 0; i < 2000; i++) {
        const text = Array.from({ length: 1 + next(16) }, () => alphabet[next(alphabet.length)]).join("");
        const want = [...native.findAll(text)];
        matches += want.length;
        const got = [...linear.findAll(text)];
        if (JSON.stringify(got) !== JSON.stringify(want)) expect(got, `${regex} on ${JSON.stringify(text)}`).toEqual(want);
      }
    }
    expect(matches).toBeGreaterThan(10_000); // the texts really exercise the patterns
  });
});
