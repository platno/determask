import { describe, expect, it } from "vitest";
import { ahoCorasick, keywordPrefilter } from "../src/ahoCorasick.js";
import { ConfigError, foldText } from "../src/index.js";

/** mulberry32 — a tiny deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("ahoCorasick (D6)", () => {
  it("finds the paper's example: he, she, his, hers in ushers", () => {
    expect(ahoCorasick(["he", "she", "his", "hers"])("ushers")).toEqual([
      [1, 1, 4],
      [0, 2, 4],
      [3, 2, 6],
    ]);
  });

  it("reports nested, overlapping and duplicate needles", () => {
    expect(ahoCorasick(["a", "aa", "a"])("aa")).toEqual([
      [0, 0, 1],
      [2, 0, 1],
      [1, 0, 2],
      [0, 1, 2],
      [2, 1, 2],
    ]);
  });

  it("keeps no state between texts", () => {
    const find = ahoCorasick(["ab"]);
    expect(find("a")).toEqual([]);
    expect(find("b")).toEqual([]);
    expect(find("ab")).toEqual([[0, 0, 2]]);
  });

  it("finds nothing for no needles, an empty needle or an empty text", () => {
    expect(ahoCorasick([])("abc")).toEqual([]);
    expect(ahoCorasick([""])("abc")).toEqual([]);
    expect(ahoCorasick(["a"])("")).toEqual([]);
  });

  it("steps by code point: offsets are UTF-16, and half a surrogate pair never matches", () => {
    expect(ahoCorasick(["𠀁"])("𠀀𠀁a")).toEqual([[0, 2, 4]]);
    expect(ahoCorasick(["\ud83d", "\ude00"])("😀")).toEqual([]);
    expect(ahoCorasick(["\ud83d"])("\ud83d!")).toEqual([[0, 0, 1]]);
  });

  it("equals a naive search over code points, over 5,000 seeded cases", () => {
    // 😀 and 😁 share a high surrogate; the lone halves are ill-formed on purpose.
    const alphabet = ["a", "b", "😀", "😁", "\ud83d", "\ude00"];
    const rand = prng(0xac75);
    const word = (max: number): string =>
      Array.from({ length: 1 + Math.floor(rand() * max) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join("");
    let total = 0;
    for (let run = 0; run < 5_000; run++) {
      const text = word(30);
      const needles = Array.from({ length: 1 + Math.floor(rand() * 5) }, () => word(4));
      const points = [...text];
      const expected: string[] = [];
      needles.forEach((needle, id) => {
        const n = [...needle];
        for (let at = 0; at + n.length <= points.length; at++) {
          if (!n.every((p, k) => p === points[at + k])) continue;
          const start = points.slice(0, at).join("").length;
          expected.push(`${id}@${start}-${start + needle.length}`);
        }
      });
      const got = ahoCorasick(needles)(text).map(([id, start, end]) => `${id}@${start}-${end}`);
      expect(got.sort(), JSON.stringify({ text, needles })).toEqual(expected.sort());
      total += expected.length;
    }
    expect(total).toBeGreaterThan(5_000); // the cases do contain matches
  });
});

describe("keywordPrefilter (D6)", () => {
  const picks = (groups: string[][], text: string): number[] =>
    [...keywordPrefilter(groups)(foldText(text).text)].sort();

  it("picks the groups one of whose keywords occurs, folded", () => {
    const groups = [["CCCD", "căn cước"], ["hộ chiếu", "passport"], ["ЈМБГ"]];
    expect(picks(groups, "Số CĂN  CƯỚC 001")).toEqual([0]);
    expect(picks(groups, "PASSPORT, JMBG")).toEqual([1, 2]);
    expect(picks(groups, "no label here")).toEqual([]);
  });

  it("errs towards running: keywords count inside longer words, and no keywords means no gate", () => {
    expect(picks([["code"], []], "barcode")).toEqual([0, 1]);
    expect(picks([["code"], []], "")).toEqual([1]);
  });

  it("refuses a keyword that folds to nothing: its gate could never open", () => {
    expect(() => keywordPrefilter([["ok"], ["\u200b"]])).toThrow(ConfigError);
  });
});
