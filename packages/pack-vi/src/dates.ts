/**
 * Vietnamese dates of birth: a day-first date beside a birth word. Any other
 * date stays readable. Patterns are written against the FOLDED view, as in
 * recognizers.ts. All test values are synthetic.
 */
import { patternRecognizer } from "@platno/determask-core";

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Does a day-first date (`05/03/1990`, `5 thang 3 nam 1990`) name a day of
 * the Gregorian calendar? Days per month: RFC 3339 section 5.7; leap years:
 * RFC 3339 Appendix C. The date is not compared with today's: that would
 * make the output depend on when it runs (D1).
 */
export function isDayFirstDate(folded: string): boolean {
  const [day, month, year] = (folded.match(/\d+/g) as string[]).map(Number) as [number, number, number];
  if (month < 1 || month > 12) return false;
  const leapDay = month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 1 : 0;
  return day >= 1 && day <= (DAYS_IN_MONTH[month - 1] as number) + leapDay;
}

/**
 * Birth words. ⛔ Never the bare syllable "sinh": it is part of "vệ sinh"
 * (hygiene), "học sinh" (pupil), "kháng sinh" (antibiotic) and many more.
 */
const BIRTH_WORDS = ["ngày sinh", "sinh ngày", "ngày tháng năm sinh", "dob", "date of birth"];
const BIRTH = "(?:ngay sinh|sinh ngay|ngay thang nam sinh|dob|date of birth)";

const NUMERIC = "\\d{1,2}(?:/\\d{1,2}/|-\\d{1,2}-|\\.\\d{1,2}\\.)\\d{4}(?!\\d)";
/** Without its "ngày", which in "sinh ngày 5 tháng 3 năm 1990" is part of the label. */
const WRITTEN = "\\d{1,2} thang \\d{1,2} nam \\d{4}(?!\\d)";
const DATE = `(?:${NUMERIC}|${WRITTEN})`;

/**
 * Context counts on both sides of a value, so in "nhập viện 01/02/2024,
 * ngày sinh: 05/03/1990" the admission date would borrow the birth word of
 * the next date. A date is skipped when the birth word after it clearly
 * labels another date — a colon follows the word, or punctuation separates
 * it from this date — and no birth word stands before it. When it is not
 * clear, both dates are masked: that is the safe direction.
 */
const NEXT_DATE_IS_THE_BIRTH_DATE = `(?:\\D{0,40}${BIRTH} ?:|[,.;]\\D{0,40}${BIRTH}) ?(?:ngay )?${DATE}`;

/**
 * "Xét nghiệm hóa sinh / vi sinh ngày …" (biochemistry, microbiology) dates a
 * lab test. The words "xét nghiệm" or "XN" are required: folded, "hóa sinh
 * ngày" is also "Hoa sinh ngày" — a person called Hoa, born on that day.
 */
const NOT_A_LAB_TEST = "(?<!(?:xet nghiem|xn) (?:hoa|vi) sinh ngay )";

const birthDate = (date: string): string =>
  `(?<!\\d)(?=${date})${NOT_A_LAB_TEST}(?:(?<=${BIRTH}\\D{0,40})|(?!${date}${NEXT_DATE_IS_THE_BIRTH_DATE}))${date}`;

/** DATE_OF_BIRTH — a real day-first calendar date. A birth word is required. */
export const dateOfBirth = patternRecognizer({
  id: "vi.date-of-birth",
  entity: "DATE_OF_BIRTH",
  locales: ["vi-VN"],
  patterns: [
    { name: "numeric", regex: birthDate(NUMERIC), score: 0.2 },
    { name: "written", regex: birthDate(WRITTEN), score: 0.2 },
  ],
  validate: (folded) => isDayFirstDate(folded),
  context: BIRTH_WORDS,
  contextBoost: 0.4,
  examples: {
    match: [
      "Ngày sinh: ⟪05/03/1990⟫",
      "BN nữ, sinh ngày ⟪5/3/1990⟫, nhập viện ngày 01/02/2024",
      "Ngày tháng năm sinh ⟪05-03-1990⟫",
      "DOB ⟪05.03.1990⟫",
      "Date of birth: ⟪29/02/2000⟫",
      "Sinh ngày ⟪05 tháng 03 năm 1990⟫",
      "Nhập viện 01/02/2024, ngày sinh: ⟪05/03/1990⟫",
    ],
    noMatch: [
      "05/03/1990",
      "CCCD cấp ngày 01/01/2021",
      "Nhập viện ngày 01 tháng 02 năm 2024",
      "Ngày sinh: 30/02/1990", // no such day
      "Ngày sinh: 29/02/1900", // not a leap year
      "Xét nghiệm hóa sinh ngày 01/02/2024",
      "Vệ sinh phòng 01/02/2024",
    ],
  },
});
