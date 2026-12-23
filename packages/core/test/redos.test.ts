/**
 * The two ReDoS gates (R10), run as `pnpm check` runs them: as scripts whose
 * exit code decides. The shipped patterns are the claim's own test, in
 * claims.test.ts; here the gates are shown patterns they must refuse.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function gate(script: "redos-lint" | "redos-timing", ...patterns: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [`${ROOT}scripts/${script}.mjs`, ...patterns]);
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

const CATASTROPHIC = "(a+)+b";
/** The shipped email pattern without the lookbehind that keeps it linear. */
const EMAIL_UNGUARDED = "[a-z0-9._%+'-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}";

describe("ReDoS gates (R10)", () => {
  it("a catastrophic pattern fails the lint AND the timing gate, and the good one beside it does not", async () => {
    const [lint, timing] = await Promise.all([
      gate("redos-lint", "ab\\d{3}", CATASTROPHIC),
      gate("redos-timing", "ab\\d{3}", CATASTROPHIC),
    ]);
    expect(lint.code).toBe(1);
    expect(lint.err).toMatch(/^REDOS "\(a\+\)\+b": exponential backtracking on .*\n$/);
    expect(lint.out).toBe("redos-lint: 2 pattern(s) checked, 1 failed\n");
    expect(timing.code).toBe(1);
    expect(timing.err).toMatch(/^REDOS "\(a\+\)\+b": did not finish within 5000 ms .*\n$/);
    expect(timing.out).toBe("redos-timing: 2 pattern(s) checked, 1 failed\n");
  }, 60_000);

  it("quadratic patterns fail both, on inputs built from the pattern itself", async () => {
    // The last two are fast on any run of digits or of one letter: only a tailored input shows them.
    const quadratic = [EMAIL_UNGUARDED, "(?:xy)+z", "x(?:[^\\n]*y)?"];
    const [lint, timing] = await Promise.all([gate("redos-lint", ...quadratic), gate("redos-timing", ...quadratic)]);
    expect(lint.err.match(/polynomial backtracking/g)).toHaveLength(quadratic.length);
    expect(lint.code).toBe(1);
    expect(timing.err.match(/t\(4n\)=/g)).toHaveLength(quadratic.length);
    expect(timing.code).toBe(1);
  }, 60_000);

  it("the timing gate also refuses a blow-up bounded in the text length, which the lint does not model", async () => {
    const [lint, timing] = await Promise.all([
      gate("redos-lint", "(?:a?){30}a{30}"),
      gate("redos-timing", "(?:a?){30}a{30}"),
    ]);
    expect(lint.code).toBe(0);
    expect(timing.code).toBe(1);
  }, 60_000);

  it("the lint tells ambiguous patterns from linear ones that look alike", async () => {
    const ambiguous = ["\\d+x", "(a*)*b", "(?:a|a)*b", "(?:ab|a|b)+c", "a*a*b", "(\\d+)\\1x", "\\d{1,5000}x", "\\s+(?!x)"];
    const linear = ["\\d+", "(?<!\\d)\\d+x", "(?:a|a)*", "(?:ab|ac)*", "www\\.[^\\s]*[^\\s.]", "^\\s+x", "\\d{1,50}x"];
    const [bad, good] = await Promise.all([gate("redos-lint", ...ambiguous), gate("redos-lint", ...linear)]);
    expect(bad.err.match(/^REDOS .* backtracking on /gm)).toHaveLength(ambiguous.length);
    expect(good).toEqual({ code: 0, out: `redos-lint: ${linear.length} pattern(s) checked, 0 failed\n`, err: "" });
  }, 60_000);

  it("the lint fails what it cannot prove: closed, never open", async () => {
    const unprovable = ["(?=a*)b", "(?<!a+)b", "(", "(?:(?:a{200}){200}){200}"];
    const { code, err } = await gate("redos-lint", ...unprovable);
    expect(code).toBe(1);
    expect(err.match(/not proven linear/g)).toHaveLength(unprovable.length);
  }, 60_000);

  it("pnpm check runs both gates", () => {
    const { scripts } = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as { scripts: Record<string, string> };
    expect(scripts["check"]?.split(" && ")).toContain("pnpm lint:redos");
    expect(scripts["lint:redos"]?.split(" && ")).toEqual(["node scripts/redos-lint.mjs", "node scripts/redos-timing.mjs"]);
  });
});
