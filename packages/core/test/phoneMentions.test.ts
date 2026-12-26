/**
 * A phone masked at one mention is masked at every other (D11), even where an
 * order, invoice, account or tax word would drop it. Run on the real packs:
 * their anti-context words are what used to leave the second mention readable.
 * All numbers are synthetic.
 */
import { describe, expect, it } from "vitest";
import { createEngine, maskJson, patternRecognizer, restoreJson, type Engine } from "../src/index.js";
import { myPack } from "../../pack-my/src/index.js";
import { sgPack } from "../../pack-sg/src/index.js";
import { srPack } from "../../pack-sr/src/index.js";
import { viPack } from "../../pack-vi/src/index.js";

const mask = (engine: Engine, text: string): string => {
  const { text: masked, map } = engine.anonymize(text, engine.analyze(text).findings);
  expect(engine.restore(masked, map)).toBe(text);
  return masked;
};

const packs = [
  { pack: viPack, locale: "vi-VN", phone: "0383456789", masked: "BN", dropped: ["đơn hàng cho", "hóa đơn", "STK", "số tài khoản"] },
  { pack: myPack, locale: "ms-MY", phone: "012-345 6789", masked: "Pesakit", dropped: ["order no.", "no. invois", "receipt no."] },
  { pack: srPack, locale: "sr-RS", phone: "064 123 4567", masked: "Pacijent", dropped: ["porudžbina", "faktura", "račun", "PIB"] },
  { pack: sgPack, locale: "en-SG", phone: "+65 9123 4567", masked: "Patient", dropped: ["order", "invoice", "receipt"] },
];

for (const { pack, locale, phone, masked, dropped } of packs) {
  describe(`${pack.id}: a phone masked once is masked after an order word too`, () => {
    const engine = createEngine({ configVersion: 1, locales: { primary: locale } }, { packs: [pack] });

    for (const word of dropped) {
      it(`"${word}": the same placeholder at both mentions, whichever comes first`, () => {
        expect(mask(engine, `${masked} ${phone}. Xyz, ${word} ${phone}`)).toBe(
          `${masked} ⟦PHONE_NUMBER_1⟧. Xyz, ${word} ⟦PHONE_NUMBER_1⟧`,
        );
        expect(mask(engine, `${word} ${phone}. Xyz, ${masked} ${phone}`)).toBe(
          `${word} ⟦PHONE_NUMBER_1⟧. Xyz, ${masked} ⟦PHONE_NUMBER_1⟧`,
        );
      });

      it(`"${word}": the same across two strings of one maskJson value`, () => {
        const input = { note: `${masked} ${phone}`, items: [`${word} ${phone}`] };
        const { value, map } = maskJson(engine, input);
        expect(value).toEqual({ note: `${masked} ⟦PHONE_NUMBER_1⟧`, items: [`${word} ⟦PHONE_NUMBER_1⟧`] });
        expect(restoreJson(engine, value, map)).toEqual(input);
      });

      it(`"${word}": a number found only after it stays readable`, () => {
        const text = `${word} ${phone}; ${word} ${phone}`;
        expect(mask(engine, text)).toBe(text);
        expect(maskJson(engine, [text, text]).value).toEqual([text, text]);
      });
    }
  });
}

describe("a copied phone", () => {
  const vi = createEngine({ configVersion: 1 }, { packs: [viPack] });

  it("takes in the brackets and the + it is written with", () => {
    for (const phone of [
      "(028) 3812 4477", "(+84) 912 345 678", "(+84 28) 3812 4477", "+84 (0)912 345 678", "(+84) (0)912 345 678",
      "+84912345678", "＋84 912 345 678", "（028） 3812 4477",
    ]) {
      expect(mask(vi, `BN ${phone}, invoice ${phone}`), phone).toBe("BN ⟦PHONE_NUMBER_1⟧, invoice ⟦PHONE_NUMBER_1⟧");
    }
    expect(mask(vi, "(028) 3812 4477 (invoice (028) 3812 4477)")).toBe("⟦PHONE_NUMBER_1⟧ (invoice ⟦PHONE_NUMBER_1⟧)");
  });

  it("leaves a bracket that is not the number's own", () => {
    expect(mask(vi, "BN 0383456789, invoice (0383456789)")).toBe("BN ⟦PHONE_NUMBER_1⟧, invoice (⟦PHONE_NUMBER_1⟧)");
  });

  it("is found after a tax word, which keeps its own label when the number passes the tax code's check", () => {
    expect(mask(vi, "BN 0912345678, MST 0912345678")).toBe("BN ⟦PHONE_NUMBER_1⟧, MST ⟦PHONE_NUMBER_1⟧");
    expect(mask(vi, "MST 0912345678")).toBe("MST 0912345678");
    expect(mask(vi, "BN 0383456789, MST 0383456789")).toBe("BN ⟦VN_TAX_CODE_1⟧, MST ⟦VN_TAX_CODE_1⟧");
  });

  it("is found at the very start of the text and in another grouping", () => {
    const { value } = maskJson(vi, ["0383456789", "invoice 0383.456.789"]);
    expect(value).toEqual(["⟦PHONE_NUMBER_1⟧", "invoice ⟦PHONE_NUMBER_2⟧"]);
    const engine = createEngine({ configVersion: 1 }, { packs: [sgPack] });
    expect(mask(engine, "6591234567; Patient +65 9123 4567")).toBe("⟦PHONE_NUMBER_1⟧; Patient ⟦PHONE_NUMBER_2⟧");
  });

  it("is not found inside a longer number that shares its digits", () => {
    const text = "mã đơn hàng 03834567890, invoice 10383456789";
    expect(mask(vi, `BN 0383456789, ${text}`)).toBe(`BN ⟦PHONE_NUMBER_1⟧, ${text}`);
  });

  it("names its source in its trace, and leaves the source's own trace alone", () => {
    const { findings } = vi.analyze("BN 0383456789, invoice 0383456789");
    expect(findings.map((f) => [f.recognizer, f.trace.map((s) => s.rule)])).toEqual([
      ["vi.phone", ["pattern:mobile"]],
      ["core.propagation", ["propagation"]],
    ]);
  });

  it("has six digits or more, and is a phone: other findings still need something to vouch for them", () => {
    const bare = (id: string, entity: string, regex: string, example: string) =>
      patternRecognizer({
        id,
        entity,
        locales: ["*"],
        patterns: [{ name: "bare", regex, score: 0.8 }],
        antiContext: ["order"],
        examples: { match: [`⟪${example}⟫`], noMatch: [`order ${example}`] },
      });
    const engine = createEngine(
      { configVersion: 1 },
      { recognizers: [bare("t.phone", "PHONE_NUMBER", "9\\d{4,5}(?!\\d)", "91234"), bare("t.id", "SOME_ID", "8\\d{7}", "81234567")] },
    );
    expect(mask(engine, "91234, order 91234")).toBe("⟦PHONE_NUMBER_1⟧, order 91234");
    expect(mask(engine, "912345, order 912345")).toBe("⟦PHONE_NUMBER_1⟧, order ⟦PHONE_NUMBER_1⟧");
    expect(mask(engine, "81234567, order 81234567")).toBe("⟦SOME_ID_1⟧, order 81234567");
  });
});
