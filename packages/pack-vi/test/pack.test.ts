import { checkExamples, createEngine } from "@platno/determask-core";
import { describe, expect, it } from "vitest";
import { CCCD_PROVINCE_CODES, isCccd, isMst, viPack } from "../src/index.js";

const engine = createEngine({ configVersion: 1, locales: { primary: "vi-VN" } }, { packs: [viPack] });
const found = (text: string) =>
  engine.analyze(text).findings.map((f) => `${f.entity}:${text.slice(f.start, f.end)}`);

describe("@platno/determask-pack-vi — pack contract", () => {
  it("is identified by its package name and serves vi-VN", () => {
    expect(viPack.id).toBe("pack-vi");
    expect(viPack.locales).toEqual(["vi-VN"]);
  });

  it("ships the seven documented recognizers", () => {
    expect(viPack.recognizers.map((r) => r.id)).toEqual([
      "vi.personal-id",
      "vi.legacy-id-card",
      "vi.tax-code",
      "vi.health-insurance-card",
      "vi.social-insurance-number",
      "vi.phone",
      "vi.date-of-birth",
    ]);
  });

  for (const r of viPack.recognizers) {
    it(`${r.id}: every embedded example holds (D20)`, () => {
      expect(checkExamples(r)).toEqual([]);
    });
  }

  it("does not run for a locale another loaded pack is made for", () => {
    const withSr = createEngine({ configVersion: 1 }, { packs: [viPack], recognizers: [{ id: "t.other", entities: ["OTHER"], locales: ["sr-RS"], analyze: () => [] }] });
    expect(withSr.analyze("CCCD 001099012345", { locale: "sr-RS" }).findings).toEqual([]);
    expect(engine.analyze("CCCD 001099012345", { locale: "vi" }).findings).toHaveLength(1);
  });
});

describe("the label nearest the value decides", () => {
  it("masks an identifier or phone whose own label is nearer than an earlier anti-context word", () => {
    expect(found("Hóa đơn gửi bệnh nhân, CCCD 001099012345")).toEqual(["VN_PERSONAL_ID:001099012345"]);
    expect(found("hóa đơn đã gửi, SĐT 0912 345 678")).toEqual(["PHONE_NUMBER:0912 345 678"]);
    expect(found("CCCD: xem hóa đơn 001099012345")).toEqual([]); // the anti-context word is nearer
  });
});

describe("a phone masked once is masked at every other mention (D11)", () => {
  const mask = (text: string) => engine.anonymize(text, engine.analyze(text).findings).text;

  it("after an order word too, under the same placeholder", () => {
    expect(mask("BN 0383456789 tái khám ngày mai, đơn hàng cho 0383456789")).toBe(
      "BN ⟦PHONE_NUMBER_1⟧ tái khám ngày mai, đơn hàng cho ⟦PHONE_NUMBER_1⟧",
    );
  });

  it("but a number that only ever follows an order or invoice word stays readable", () => {
    const text = "Đơn hàng cho 0383456789, hóa đơn 0383456789";
    expect(mask(text)).toBe(text);
    expect(mask(`BN 0912345678. ${text}`)).toBe(`BN ⟦PHONE_NUMBER_1⟧. ${text}`);
  });
});

describe("end to end: a synthetic clinical note", () => {
  const note =
    "Bệnh nhân Nguyễn Văn An, CCCD 001099012345, thẻ BHYT DN4010123456789, " +
    "SĐT 0912 345 678. Người nhà: con trai, zalo 0383456789. " +
    "Mạch 80 l/p, HA 120/80 mmHg, glucose 5.4 mmol/L, mã đơn hàng 079203012345.";

  it("masks every identifier and leaves vitals and the order id readable", () => {
    const { findings } = engine.analyze(note, { knownValues: { PERSON: ["Nguyễn Văn An"] } });
    const { text, map } = engine.anonymize(note, findings);
    expect(text).toBe(
      "Bệnh nhân ⟦PERSON_1⟧, CCCD ⟦VN_PERSONAL_ID_1⟧, thẻ BHYT ⟦VN_HEALTH_INSURANCE_CARD_1⟧, " +
        "SĐT ⟦PHONE_NUMBER_1⟧. Người nhà: con trai, zalo ⟦PHONE_NUMBER_2⟧. " +
        "Mạch 80 l/p, HA 120/80 mmHg, glucose 5.4 mmol/L, mã đơn hàng 079203012345.",
    );
    expect(engine.restore(text, map)).toBe(note);
  });

  it("leaves the founding research's numbers-only probe untouched", () => {
    expect(found("Invoice 0312345678, qty 1000000, ts 1732521600, glucose 5.4")).toEqual([]);
  });

  it("masks a tax code as a tax code, not as the phone it also looks like (F7)", () => {
    expect(found("MST 0791234569")).toEqual(["VN_TAX_CODE:0791234569"]);
  });

  it("does not let one number's context leak to the next (window stops at a number)", () => {
    // "CMND" is context for the 9-digit card, not for the BHXH number after it
    expect(found("CMND 012345678, 7912345678")).toEqual(["VN_LEGACY_ID_CARD:012345678"]);
  });

  it("does not reject an identifier because of a common word nearby", () => {
    // "lo" (worry) and "tài khoản" (account) are not anti-context
    expect(found("Bệnh nhân lo lắng, CCCD 001099012345")).toEqual(["VN_PERSONAL_ID:001099012345"]);
    expect(found("tài khoản Zalo 0912345678")).toEqual(["PHONE_NUMBER:0912345678"]);
  });

  it("finds identifiers typed straight against their label, as hand-entered records do", () => {
    expect(found("CCCD001099012345")).toEqual(["VN_PERSONAL_ID:001099012345"]);
    expect(found("SĐT0912345678")).toEqual(["PHONE_NUMBER:0912345678"]);
    expect(found("MST0791234569")).toEqual(["VN_TAX_CODE:0791234569"]); // and still not a phone
    expect(found("BHYT:DN4010123456789")).toEqual(["VN_HEALTH_INSURANCE_CARD:DN4010123456789"]);
  });

  it("finds the record's phone in the note whatever its grouping", () => {
    const note = "Người nhà gọi 0912.345.678 lúc 8h; SĐT trong hồ sơ: 0912 345 678";
    const { findings } = engine.analyze(note, { knownValues: { PHONE_NUMBER: ["0912345678"] } });
    const { text } = engine.anonymize(note, findings);
    expect(text).toBe("Người nhà gọi ⟦PHONE_NUMBER_1⟧ lúc 8h; SĐT trong hồ sơ: ⟦PHONE_NUMBER_2⟧");
  });

  it("marks phones with their country", () => {
    expect(engine.analyze("SĐT 0912345678").findings[0]!.attrs).toEqual({ country: "VN" });
  });
});

describe("isCccd — Decree 137/2015 Art. 13, Circular 59/2021 Art. 7", () => {
  it("holds exactly the 63 pre-2025 province codes", () => {
    expect(CCCD_PROVINCE_CODES.size).toBe(63);
    expect(CCCD_PROVINCE_CODES.has("001")).toBe(true); // Hà Nội
    expect(CCCD_PROVINCE_CODES.has("079")).toBe(true); // TP Hồ Chí Minh
    expect(CCCD_PROVINCE_CODES.has("096")).toBe(true); // Cà Mau
    expect(CCCD_PROVINCE_CODES.has("003")).toBe(false); // never assigned
  });

  it("accepts every century digit 0–3 and rejects the rest", () => {
    for (const d of "0123") expect(isCccd(`001${d}99012345`), d).toBe(true);
    for (const d of "456789") expect(isCccd(`001${d}99012345`), d).toBe(false);
  });

  it("rejects wrong lengths and non-digits", () => {
    expect(isCccd("00109901234")).toBe(false);
    expect(isCccd("0010990123456")).toBe(false);
    expect(isCccd("00109901234a")).toBe(false);
  });
});

describe("isMst — mod-11, weights 31 29 23 19 17 13 7 5 3", () => {
  it("accepts published enterprise codes and synthetic ones", () => {
    // public business identifiers, not personal data
    for (const c of ["0100109106", "0100686209", "0300588569", "0100000003", "0791234569"]) {
      expect(isMst(c), c).toBe(true);
    }
  });

  it("accepts a 13-digit branch code, with or without the dash", () => {
    expect(isMst("0100109106-001")).toBe(true);
    expect(isMst("0100109106001")).toBe(true);
  });

  it("rejects a wrong check digit, a remainder of 0, and malformed input", () => {
    expect(isMst("0100109107")).toBe(false);
    for (let d = 0; d <= 9; d++) expect(isMst(`100000008${d}`)).toBe(false); // remainder 0: no valid digit
    expect(isMst("010010910")).toBe(false);
    expect(isMst("01001091061")).toBe(false);
    expect(isMst("01001091a6")).toBe(false);
  });
});

describe("numbers grouped with en or em dashes", () => {
  it("finds a phone typed with en dashes", () => {
    expect(found("SĐT 0912–345–678")).toEqual(["PHONE_NUMBER:0912–345–678"]);
  });
});

describe("a CCCD that fails its structure check", () => {
  // province code 003 is not listed; century digit 4
  const failing = ["003099012345", "001499012345", "003 099 012 345"];

  it("is masked after its label, marked unverified", () => {
    for (const c of failing) {
      const text = `CCCD: ${c}`;
      const { findings } = engine.analyze(text);
      expect(engine.anonymize(text, findings).text, text).toBe("CCCD: ⟦VN_PERSONAL_ID_1⟧");
      expect(findings[0]!.attrs, text).toEqual({ checksum: "unverified" });
    }
  });

  it("is left alone without a label, or after an order word", () => {
    for (const c of failing) expect(found(c), c).toEqual([]);
    expect(found("Mã đơn hàng 003099012345")).toEqual([]);
  });

  it("does not mark a valid CCCD, which needs no label", () => {
    const [finding] = engine.analyze("001099012345").findings;
    expect(finding!.entity).toBe("VN_PERSONAL_ID");
    expect(finding!.attrs).toBeUndefined();
  });
});

describe("phones with a bracketed country or area code", () => {
  const whole = (text: string) => expect(found(`SĐT ${text}.`), text).toEqual([`PHONE_NUMBER:${text}`]);

  it("masks the whole written form, brackets and (0) included", () => {
    for (const p of [
      "(028) 3812 4477", "(+84) 912 345 678", "(+84)912345678", "+84 (0)912 345 678",
      "(0084) 912 345 678", "(+84) (0)912 345 678", "+84 (28) 3812 4477", "+84 (028) 3812 4477",
      "(+84 28) 3812 4477", "(+84) (28) 3812 4477", "+84 (0) 28 3812 4477",
      "(0236) 382 2000", "+84 (236) 382 2000", // three-digit area codes take seven digits
      "(091) 234 5678", "(+84) 1223456789",
    ]) {
      whole(p);
    }
  });

  it("masks a bracketed landline or mobile without a phone word", () => {
    for (const p of ["(028) 3812 4477", "(+84) 912 345 678"]) {
      expect(found(`gặp ${p} nhé`), p).toEqual([`PHONE_NUMBER:${p}`]);
    }
  });

  it("keeps anti-context, context and length rules", () => {
    for (const s of [
      "Invoice (028) 3812 4477", "MST (+84) 912 345 678", "(+84) 1223456789", "(028) 3812 447",
      "(028) 3812 44770", "(0236) 382 20000", "(012) 345 6789",
    ]) {
      expect(found(s), s).toEqual([]);
    }
  });
});
