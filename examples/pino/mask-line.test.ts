/**
 * The recipe's hook, run on lines copied from pino 10.4.0's output. pino is
 * not a dependency of this repository, so the hook gets each line the way
 * `hooks.streamWrite` would: one string of JSON with a newline.
 */
import { readFileSync } from "node:fs";
import { createEngine, maskJson, type Recognizer } from "@platno/determask-core";
import { corePack } from "@platno/determask-pack-core";
import { srPack } from "@platno/determask-pack-sr";
import { sgPack } from "@platno/determask-pack-sg";
import { viPack } from "@platno/determask-pack-vi";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMaskLine } from "./mask-line.js";

const engine = createEngine({ configVersion: 1 }, { packs: [corePack, viPack, sgPack] });
const maskLine = createMaskLine(engine);

// child({ customer }).info({ card, cccd, nric }, "payment by %s", email)
const INFO =
  '{"level":30,"time":1798291427742,"pid":4242,"hostname":"web-1","customer":"jane.doe@example.com","card":"4111 1111 1111 1111","cccd":"001099012345","nric":"S1234567D","msg":"payment by jane.doe@example.com"}\n';
// logger.error(new Error("card … declined, call …"))
const ERROR =
  '{"level":50,"time":1798291427742,"pid":4242,"hostname":"web-1","err":{"type":"Error","message":"card 4111111111111111 declined, call 0912 345 678","stack":"Error: card 4111111111111111 declined, call 0912 345 678\\n    at charge (file:///app/pay.js:13:16)"},"msg":"card 4111111111111111 declined, call 0912 345 678"}\n';

const PII = ["jane.doe@example.com", "4111 1111 1111 1111", "4111111111111111", "001099012345", "S1234567D", "0912 345 678"];

afterEach(() => {
  vi.useRealTimers();
});

describe("pino streamWrite recipe", () => {
  it("replaces e-mails, cards and pack identifiers with placeholders, child bindings included", () => {
    const out = maskLine(INFO);
    expect(out.endsWith("}\n")).toBe(true);
    expect(JSON.parse(out)).toEqual({
      level: 30,
      time: 1798291427742,
      pid: 4242,
      hostname: "web-1",
      customer: "⟦EMAIL_ADDRESS_1⟧",
      card: "⟦CREDIT_CARD_1⟧",
      cccd: "⟦VN_PERSONAL_ID_1⟧",
      nric: "⟦SG_NRIC_FIN_1⟧",
      msg: "payment by ⟦EMAIL_ADDRESS_1⟧",
    });
  });

  it("masks a serialized error: message, stack and msg", () => {
    const out = maskLine(ERROR);
    for (const value of PII) expect(out).not.toContain(value);
    expect(JSON.parse(out).err.message).toBe("card ⟦CREDIT_CARD_1⟧ declined, call ⟦PHONE_NUMBER_1⟧");
    expect(JSON.parse(out).err.stack).toContain("at charge (file:///app/pay.js:13:16)");
  });

  it("keeps pino's clock even when it passes an ID check, but masks any other number under `time`", () => {
    const serbian = createEngine({ configVersion: 1 }, { packs: [corePack, srPack] });
    const now = 1801000000007; // also passes as a JMBG
    expect(maskJson(serbian, { time: now }).value).not.toEqual({ time: now });
    vi.useFakeTimers({ now });
    const hook = createMaskLine(serbian);
    expect(hook(`{"level":30,"time":${now}}\n`)).toBe(`{"level":30,"time":${now}}\n`);
    // A logged `time` field follows pino's own and wins when the line is parsed.
    expect(hook(`{"level":30,"time":${now},"time":4111111111111111}\n`)).toBe('{"level":30,"time":"⟦CREDIT_CARD_1⟧"}\n');
  });

  describe("when masking throws", () => {
    const WITHHELD = '{"level":50,"time":1798291427742,"msg":"log entry withheld: masking failed"}\n';
    /** Fails on every string, with the text in the error message. */
    const broken: Recognizer = {
      id: "test.broken",
      entities: ["X"],
      locales: ["*"],
      analyze: ({ original }) => {
        throw new Error(`cannot read ${original}`);
      },
    };

    it.each([
      ["a recognizer throws", createMaskLine(createEngine({ configVersion: 1 }, { recognizers: [broken] })), INFO],
      ["the entry holds placeholder-shaped text", maskLine, INFO.replace("payment by", "⟦EMAIL_ADDRESS_1⟧")],
      ["the line is not JSON", maskLine, INFO.slice(0, -3)],
    ])("%s: the line says the entry was withheld and holds no original values", (_, hook, line) => {
      vi.useFakeTimers({ now: 1798291427742 });
      const out = hook(line);
      expect(out).toBe(WITHHELD);
      for (const value of PII) expect(out).not.toContain(value);
    });
  });

  it("is documented as not finding secrets", () => {
    const recipe = readFileSync(new URL("../../docs/recipes/pino.md", import.meta.url), "utf8");
    expect(recipe).toContain("determask does not find secrets such as passwords or API keys");
  });
});
