/**
 * The runtime parity gate (D1) must go red when one runtime disagrees.
 *
 * claims.test.ts runs scripts/runtime-parity.mjs on the real build. Here it
 * runs on a copy of the build with a fault planted that only one runtime
 * sees, so every leg — Node, Bun, browser — is shown to be compared, not
 * just started. Needs `pnpm build` first.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** An expression that is true on one runtime only. */
const ONLY_ON = {
  node: `typeof Bun === "undefined" && typeof window === "undefined"`,
  bun: `typeof Bun !== "undefined"`,
  chromium: `typeof window !== "undefined"`,
};

const linkAllModules = (to: string): void => symlinkSync(join(ROOT, "node_modules"), to, "dir");

/** The same modules, but the first Bun platform package listed is for a system this is not. */
function linkForeignBunFirst(to: string): void {
  const from = join(ROOT, "node_modules");
  const bun = realpathSync(join(from, "bun"));
  const { optionalDependencies } = JSON.parse(readFileSync(join(bun, "package.json"), "utf8")) as {
    optionalDependencies: Record<string, string>;
  };
  for (const dir of ["bun", "@oven/bun-foreign"]) mkdirSync(join(to, dir), { recursive: true });
  for (const name of ["playwright-core", "@sparticuz"]) symlinkSync(join(from, name), join(to, name), "dir");
  for (const name of Object.keys(optionalDependencies)) {
    const installed = join(bun, "..", name);
    if (existsSync(installed)) symlinkSync(installed, join(to, name), "dir");
  }
  const manifest = (dir: string, value: object) => writeFileSync(join(to, dir, "package.json"), JSON.stringify(value));
  manifest("bun", { name: "bun", optionalDependencies: { "@oven/bun-foreign": "0.0.0", ...optionalDependencies } });
  manifest("@oven/bun-foreign", { name: "@oven/bun-foreign", os: ["none"], cpu: [process.arch] });
}

/**
 * Run the gate on a copy of the build with `code` in front of its exports;
 * the code may shadow one of them. Each run has its own copy, so the tests
 * can run at the same time.
 */
async function gateWith(code: string, linkModules = linkAllModules): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const copy = mkdtempSync(join(tmpdir(), "determask-runtimes-"));
  try {
    const dist = join(copy, "packages/core/dist");
    mkdirSync(join(copy, "scripts"));
    cpSync(join(ROOT, "scripts/runtime-parity.mjs"), join(copy, "scripts/runtime-parity.mjs"));
    cpSync(join(ROOT, "packages/core/dist"), dist, { recursive: true });
    linkModules(join(copy, "node_modules"));
    renameSync(join(dist, "index.js"), join(dist, "real.js"));
    writeFileSync(join(dist, "index.js"), `export * from "./real.js";\nimport * as real from "./real.js";\n${code}\n`);

    const child = spawn("node", [join(copy, "scripts/runtime-parity.mjs")], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const [status] = (await once(child, "close")) as [number | null];
    return { status, stdout, stderr };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

describe.concurrent("runtime parity gate (D1)", { timeout: 120_000 }, () => {
  it("passes on the copy when the planted code changes nothing", async ({ expect }) => {
    const gate = await gateWith(`export const foldText = (text) => real.foldText(text);`);
    expect(gate.status, gate.stderr).toBe(0);
  });

  it("picks this system's Bun when packages for other systems are installed too", async ({ expect }) => {
    const gate = await gateWith("", linkForeignBunFirst);
    expect(gate.status, gate.stderr).toBe(0);
  });

  // Node is the reference, so when Node is the odd one out both others differ from it.
  for (const [runtime, reported] of [
    ["node", ["bun", "chromium"]],
    ["bun", ["bun"]],
    ["chromium", ["chromium"]],
  ] as const) {
    it(`fails when only ${runtime} folds one character differently`, async ({ expect }) => {
      const gate = await gateWith(`export const foldText = (text) => {
        const view = real.foldText(text);
        return ${ONLY_ON[runtime]} ? { ...view, text: view.text.replace("tai kham", "tai khan") } : view;
      };`);
      expect(gate.status).toBe(1);
      expect(gate.stderr.match(/^FAIL \w+: output differs from node/gm)).toEqual(
        reported.map((name) => `FAIL ${name}: output differs from node`),
      );
      expect(gate.stdout).not.toContain("OK");
    });
  }

  for (const runtime of ["node", "bun", "chromium"] as const) {
    it(`fails, never skips, when the core does not load on ${runtime}`, async ({ expect }) => {
      const gate = await gateWith(`if (${ONLY_ON[runtime]}) throw new Error("planted");`);
      expect(gate.status).toBe(1);
      expect(gate.stderr).toContain("planted");
      expect(gate.stdout).not.toContain("OK");
    });
  }
});
