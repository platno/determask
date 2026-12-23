import { createEngine, maskJson } from "@platno/determask-core";
import { describe, expect, it } from "vitest";
import { isDayFirstDate, viPack } from "../src/index.js";

// Every date here is synthetic. The recognizer's own examples run in pack.test.ts.
const engine = createEngine({ configVersion: 1, locales: { primary: "vi-VN" } }, { packs: [viPack] });
const mask = (text: string) => engine.anonymize(text, engine.analyze(text).findings).text;

const FORMS = ["05/03/1990", "5/3/1990", "05-03-1990", "05.03.1990", "05 tháng 03 năm 1990"];
const BIRTH_WORDS = ["Ngày sinh:", "Sinh ngày", "Ngày tháng năm sinh:", "DOB:", "Date of birth:", "NGAY SINH"];

describe("vi.date-of-birth", () => {
  for (const word of BIRTH_WORDS) {
    it(`masks every written form after "${word}"`, () => {
      for (const form of FORMS) expect(mask(`${word} ${form}, nam`), form).toBe(`${word} ⟦DATE_OF_BIRTH_1⟧, nam`);
    });
  }

  it("keeps the word ngày of the long form, which may belong to the label", () => {
    expect(mask("Ngày sinh: ngày 5 tháng 3 năm 1990.")).toBe("Ngày sinh: ngày ⟦DATE_OF_BIRTH_1⟧.");
    expect(mask("sinh ngày 5 tháng 3 năm 1990.")).toBe("sinh ngày ⟦DATE_OF_BIRTH_1⟧.");
  });

  it("finds nothing without a birth word", () => {
    for (const form of FORMS) {
      for (const label of ["", "cấp ngày ", "nhập viện ngày ", "ngày xét nghiệm: "]) {
        expect(engine.analyze(label + form).findings, label + form).toEqual([]);
      }
    }
  });

  it("masks only the birth date among the other dates of a note, in either order", () => {
    const after = "Ngày sinh: 05/03/1990. Nhập viện ngày 01/02/2024, CCCD cấp ngày 01/01/2021.";
    expect(mask(after)).toBe(after.replace("05/03/1990", "⟦DATE_OF_BIRTH_1⟧"));
    for (const before of [
      "Nhập viện ngày 01/02/2024, sinh ngày 05/03/1990",
      "Nhập viện 01/02/2024 Ngày sinh: 05/03/1990",
      "Nhập viện ngày 1 tháng 2 năm 2024; ngày sinh: ngày 05/03/1990",
    ]) {
      expect(mask(before)).toBe(before.replace("05/03/1990", "⟦DATE_OF_BIRTH_1⟧"));
    }
  });

  it("still masks a birth date whose label follows it, or that has labels on both sides", () => {
    expect(mask("05/03/1990 (ngày sinh)")).toBe("⟦DATE_OF_BIRTH_1⟧ (ngày sinh)");
    expect(mask("Ngày sinh mẹ: 05/03/1990, ngày sinh con: 01/02/2024")).toBe(
      "Ngày sinh mẹ: ⟦DATE_OF_BIRTH_1⟧, ngày sinh con: ⟦DATE_OF_BIRTH_2⟧",
    );
    expect(mask("Ngày sinh: 05/03/1990, DOB: 05-03-1990")).not.toContain("1990");
  });

  it("masks both dates when it cannot tell which one the birth word labels", () => {
    expect(mask("05/03/1990 (ngày sinh), khám 01/02/2024")).toBe("⟦DATE_OF_BIRTH_1⟧ (ngày sinh), khám ⟦DATE_OF_BIRTH_2⟧");
    expect(mask("05/03/1990 ngày sinh 01/02/2024")).toBe("⟦DATE_OF_BIRTH_1⟧ ngày sinh ⟦DATE_OF_BIRTH_2⟧");
  });

  it("does not read a biochemistry or microbiology test date as 'sinh ngày'", () => {
    for (const text of ["Xét nghiệm hóa sinh ngày 01/02/2024", "XN vi sinh ngày 1 tháng 2 năm 2024"]) {
      expect(mask(text)).toBe(text);
    }
    // a person named Hoa or Vi is not a laboratory
    expect(mask("Trần Thị Hoa sinh ngày 05/03/1990")).toBe("Trần Thị Hoa sinh ngày ⟦DATE_OF_BIRTH_1⟧");
    expect(mask("Trần Tường Vi sinh ngày 05/03/1990")).toBe("Trần Tường Vi sinh ngày ⟦DATE_OF_BIRTH_1⟧");
  });

  it("masks a maskJson field named for the birth date, and only that field", () => {
    for (const key of ["ngay_sinh", "ngaySinh", "dob", "date_of_birth"]) {
      expect(maskJson(engine, { [key]: "05/03/1990", ngay_cap: "01/01/2021" }).value).toEqual({
        [key]: "⟦DATE_OF_BIRTH_1⟧",
        ngay_cap: "01/01/2021",
      });
    }
  });
});

describe("isDayFirstDate — RFC 3339 section 5.7 and Appendix C", () => {
  it("accepts the last day of every month and rejects the day after it", () => {
    const last = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    last.forEach((day, i) => {
      expect(isDayFirstDate(`${day}/${i + 1}/1990`), `month ${i + 1}`).toBe(true);
      expect(isDayFirstDate(`${day + 1}/${i + 1}/1990`), `month ${i + 1}`).toBe(false);
    });
  });

  it("knows leap years, the century rule included", () => {
    expect(isDayFirstDate("29/02/1992")).toBe(true);
    expect(isDayFirstDate("29/02/2000")).toBe(true);
    expect(isDayFirstDate("29/02/1900")).toBe(false);
    expect(isDayFirstDate("29/02/1990")).toBe(false);
  });

  it("rejects day 0, month 0 and month 13, and never compares with today (D1)", () => {
    expect(isDayFirstDate("00/03/1990")).toBe(false);
    expect(isDayFirstDate("05/00/1990")).toBe(false);
    expect(isDayFirstDate("05/13/1990")).toBe(false);
    expect(isDayFirstDate("05/03/9990")).toBe(true);
  });
});
