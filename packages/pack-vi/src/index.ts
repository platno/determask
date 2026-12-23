/**
 * Vietnamese locale pack: the 12-digit personal ID (CCCD), the legacy
 * 9-digit ID card (CMND), the enterprise tax code (MST), the health
 * insurance card (BHYT), the social insurance number (BHXH), phone numbers
 * and dates of birth. See README.md for sources and what is not covered yet.
 */
import type { Pack } from "@platno/determask-core";
import { dateOfBirth } from "./dates.js";
import { healthInsuranceCard, legacyIdCard, personalId, phone, socialInsuranceNumber, taxCode } from "./recognizers.js";

export { dateOfBirth, isDayFirstDate } from "./dates.js";
export { healthInsuranceCard, legacyIdCard, personalId, phone, socialInsuranceNumber, taxCode } from "./recognizers.js";
export { CCCD_PROVINCE_CODES, isCccd, isMst } from "./validators.js";

export const viPack: Pack = {
  id: "pack-vi",
  locales: ["vi-VN"],
  recognizers: [personalId, legacyIdCard, taxCode, healthInsuranceCard, socialInsuranceNumber, phone, dateOfBirth],
};
