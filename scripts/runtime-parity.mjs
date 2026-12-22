#!/usr/bin/env node
/**
 * Runtime parity gate (D1): the BUILT core gives the same bytes on Node, on
 * Bun and in a headless browser.
 *
 *   node scripts/runtime-parity.mjs      (after `pnpm build`)
 *
 * This one file runs in all three. Each runtime imports it, runs the same
 * fixtures through the same `packages/core/dist`, and returns one JSON
 * string: folded views with their offsets, findings with scores and traces,
 * masked and restored text, and the errors that withhold a text. The parent
 * compares the strings byte for byte with Node's.
 *
 * Fails closed: a runtime that is missing, crashes or returns nothing fails
 * the gate; it is never skipped.
 *
 * Bun and Chromium are pinned devDependencies, so `pnpm install` is all the
 * setup there is. On Linux x64 the browser is @sparticuz/chromium, a headless
 * build that needs no system packages; elsewhere it is the installed Chrome.
 *
 * What it does not promise: folding and word boundaries read the runtime's
 * own Unicode tables, so a character added in a newer Unicode version than
 * another runtime knows can differ. The sweep below therefore covers blocks
 * whose code points were all assigned long ago.
 */
import * as core from "../packages/core/dist/index.js";

// ── the fixtures: runs on every runtime, so no Node, Bun or DOM API here ────

const KNOWN = {
  PERSON: ["Nguyễn Văn An", "Hoa", "Đorđe Šćekić", "Petar Petrović", "田中太郎", "김민수", "张伟", "สมชาย", "Strauß", "فاطمة"],
  PHONE_NUMBER: ["0912 345 678"],
};

const TEXTS = [
  "",
  "Bệnh nhân Nguyễn Văn An, SĐT 0912 345 678. Tái khám: nguyen van an.",
  "BN NGUYEN  VAN\u200bAN; Nguye\u0302\u0303n Va\u0306n An; Nguyễn\u00a0Văn\u3000An",
  "SĐT ０９１２３４５６７８, zalo 0912.345.678, cũ 0912–345–678, mới 10912345678",
  "هاتف ٠٩١٢٣٤٥٦٧٨ — فاطمه, محـــمد; Петар Петровић; ĐORĐE ŠĆEKIĆ",
  "田中太郎さんは𠀀Hoa。김민수님이, 김민숙님이; 患者张伟今天来院; คุณสมชายมา",
  "😀😀 Hoa 𐐀Hoa Hoàng hoa_x STRAUSS ẞ İı ﬁle Σίσυφος ΣΑΣ",
  "code ab123, invoice ab124; invoice code ab125; ref ab126 then AB１２７ and later ab123",
  "lone \ud83d high, low \ude00 and Hoa\ud800",
  "BP 120/80 mmHg, glucose 5.4 mmol/L, ICD E11.9, trace 4f9c2a1e-77d0, v2.3.1",
  "tab\tline\r\nsep\u2028par\u2029nel\u0085bom\ufeffend",
];

/** Blocks the folding and boundary rules name, as [first, last, step]; see the header. */
const BLOCKS = [
  [0x0000, 0x036f, 1], // Latin, IPA, spacing modifiers, combining marks
  [0x0400, 0x052f, 1], // Cyrillic
  [0x0600, 0x06ff, 1], // Arabic
  [0x0900, 0x097f, 1], // Devanagari
  [0x0e01, 0x0e3a, 1], // Thai
  [0x1100, 0x11ff, 1], // Hangul jamo
  [0x1e00, 0x1eff, 1], // Latin Extended Additional (Vietnamese)
  [0x2000, 0x2064, 1], // punctuation, spaces, format characters
  [0x3041, 0x3096, 1], // Hiragana
  [0x30a0, 0x30ff, 1], // Katakana
  [0x4e00, 0x9fa5, 97], // Han
  [0xac00, 0xd7a3, 31], // Hangul syllables
  [0xff01, 0xffbe, 1], // full-width and half-width forms
  [0x10400, 0x1044f, 1], // Deseret: astral, with case
  [0x1d400, 0x1d454, 1], // mathematical letters
  [0x1d7ce, 0x1d7ff, 1], // mathematical digits
  [0x20000, 0x2a6d6, 997], // CJK Extension B
];

const FAIL_CLOSED = [core.ConfigError, core.WithheldError, core.RestoreError];

/** A determask error is an output like any other; anything else is a broken fixture. */
function attempt(fn) {
  try {
    return fn();
  } catch (e) {
    if (!FAIL_CLOSED.some((Err) => e instanceof Err)) throw e;
    return { error: e.name, message: e.message };
  }
}

/** mulberry32, as in properties.test.ts: the same "random" texts everywhere. */
function prng(a) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomTexts(count) {
  const parts = ["Hoa", "hòa", "ab123", "code", "invoice", "0912345678", "0912", "Đ", "ễ", " ", "\u200b", "-", ".", "😀", "𠀀", "さん", "김민수", "\u0301", "\ud83d"];
  const rand = prng(0xd1);
  const pick = () => parts[Math.floor(rand() * parts.length)];
  return Array.from({ length: count }, () => Array.from({ length: 1 + Math.floor(rand() * 12) }, pick).join(""));
}

/** Every fixture's output, as one JSON string (lone surrogates come out escaped). */
export function runFixtures() {
  const code = core.patternRecognizer({
    id: "parity.code",
    entity: "TEST_CODE",
    locales: ["*"],
    patterns: [{ name: "code", regex: "ab\\d{3}", score: 0.3 }],
    validate: (folded) => (folded === "ab126" ? { score: 0.7, attrs: { kind: "regraded" }, note: "listed" } : true),
    context: ["code"],
    antiContext: ["invoice"],
    examples: { match: ["code ⟪ab123⟫"], noMatch: ["ab123"] },
  });
  const broken = { id: "parity.broken", entities: ["X"], locales: ["*"], analyze: () => null.x };
  const engine = core.createEngine({ configVersion: 1 }, { recognizers: [code] });

  const mask = (text) =>
    attempt(() => {
      const { findings } = engine.analyze(text, { locale: "vi-VN", knownValues: KNOWN });
      const masked = engine.anonymize(text, findings);
      const stream = core.createStreamRestorer(engine, masked.map);
      const chunks = masked.text.match(/[^]{1,5}/g) ?? [];
      return {
        text,
        findings,
        masked,
        restored: ["text", "html", "json"].map((format) => engine.restore(masked.text, masked.map, { format })),
        streamed: [...chunks.map((c) => stream.push(c)), stream.end()],
      };
    });

  const record = {
    user: { fullName: "Nguyễn Văn An", phone: 912345678, "Hoa's note": "<b>Hoa</b> \"0912.345.678\"" },
    code: ["ab123", -0, 1e21, 0.1, null, true],
  };
  const json = core.maskJson(engine, record, { knownValues: KNOWN });

  const sweep = BLOCKS.map(([first, last, step]) => {
    const rows = [];
    for (let cp = first; cp <= last; cp += step) {
      const ch = String.fromCodePoint(cp);
      const glued = `a${ch}1${ch}`;
      rows.push([core.foldText(glued).text, core.hasWordBoundaries(glued, 0, 1), core.hasWordBoundaries(glued, 1 + ch.length, 2 + ch.length)]);
    }
    return rows;
  });

  return JSON.stringify({
    exports: Object.keys(core).sort(),
    folded: TEXTS.map((text) => core.foldText(text)),
    texts: TEXTS.map(mask),
    random: randomTexts(500).map(mask),
    json: [json, core.restoreJson(engine, json.value, json.map)],
    examples: core.checkExamples(code),
    errors: [
      attempt(() => core.createEngine({ configVersion: 1, tresholds: {} })),
      attempt(() => core.patternRecognizer({ id: "p", entity: "X", locales: ["*"], patterns: [{ name: "bad", regex: "(", score: 1 }], examples: { match: ["⟪a⟫"], noMatch: ["b"] } })),
      attempt(() => core.createEngine({ configVersion: 1 }, { recognizers: [broken] }).analyze("Hoa")),
      attempt(() => engine.anonymize("⟦PERSON_1⟧ planted", [])),
      attempt(() => engine.restore("⟦PERSON_9⟧", {})),
      attempt(() => core.maskJson(engine, { at: new Date(0) })),
    ],
    sweep,
  });
}

// ── the parent: Node only ────────────────────────────────────────────────────

async function runNodeOrBun(command) {
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  return execFileSync(command, [fileURLToPath(import.meta.url), "--emit"], {
    maxBuffer: 1 << 28,
    timeout: 60_000,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/**
 * Bun's binary, from the platform package: the `bun` wrapper needs an install
 * script pnpm does not run. Packages for other systems may be installed too,
 * so the one to run is chosen by the os, cpu and libc its manifest declares.
 */
async function bunBinary() {
  const { createRequire } = await import("node:module");
  const { dirname, join } = await import("node:path");
  const manifest = createRequire(import.meta.url).resolve("bun/package.json");
  const require = createRequire(manifest);
  const glibc = process.platform === "linux" && process.report.getReport().header.glibcVersionRuntime !== undefined;
  for (const name of Object.keys(require(manifest).optionalDependencies)) {
    let path;
    try {
      path = require.resolve(`${name}/package.json`);
    } catch {
      continue; // not installed: pnpm normally skips other systems' packages
    }
    const { os, cpu, libc } = require(path);
    if (!os.includes(process.platform) || !cpu.includes(process.arch)) continue;
    if (libc !== undefined && !libc.includes(glibc ? "glibc" : "musl")) continue;
    return join(dirname(path), "bin", process.platform === "win32" ? "bun.exe" : "bun");
  }
  throw new Error(`no Bun binary installed for ${process.platform}-${process.arch}`);
}

/** Unpack @sparticuz/chromium, and the NSS libraries it links, into `dir`. */
async function unpackChromium(dir) {
  const { execFileSync } = await import("node:child_process");
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { brotliDecompressSync } = await import("node:zlib");
  const bin = new URL("../bin/", import.meta.resolve("@sparticuz/chromium"));
  const unpack = (name) => brotliDecompressSync(readFileSync(fileURLToPath(new URL(name, bin))));
  const executablePath = join(dir, "chromium");
  writeFileSync(executablePath, unpack("chromium.br"), { mode: 0o755 });
  execFileSync("tar", ["-xf", "-", "-C", dir], { input: unpack("al2023.tar.br") });
  return { executablePath, env: { ...process.env, LD_LIBRARY_PATH: join(dir, "lib") } };
}

async function runBrowser() {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { chromium } = await import("playwright-core");
  const dir = mkdtempSync(join(tmpdir(), "determask-parity-"));
  let browser;
  try {
    const bundled = process.platform === "linux" && process.arch === "x64";
    browser = await chromium.launch(bundled ? await unpackChromium(dir) : { channel: "chrome" });
    const page = await browser.newPage();
    // Nothing leaves the machine: every request is answered here, and only
    // this file and the built core are served.
    await page.route("**/*", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      if (!/^\/(scripts\/runtime-parity\.mjs|packages\/core\/dist\/\w+\.js)$/.test(pathname)) return route.abort();
      return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: readFileSync(new URL(`..${pathname}`, import.meta.url)) });
    });
    await page.goto("http://determask.invalid/");
    const output = await page.evaluate(async () => (await import("/scripts/runtime-parity.mjs")).runFixtures());
    return { version: browser.version(), output: Buffer.from(output, "utf8") };
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { execFileSync } = await import("node:child_process");
  if (process.versions.bun !== undefined || globalThis.Deno !== undefined) {
    throw new Error("run this with node; it starts the other runtimes itself");
  }
  const runtimes = {
    node: async () => ({ version: process.versions.node, output: await runNodeOrBun(process.execPath) }),
    bun: async () => {
      const bun = await bunBinary();
      // `Bun.version` exists on Bun only, so this cannot be Node under another name.
      const version = execFileSync(bun, ["-p", "Bun.version"], { encoding: "utf8" }).trim();
      return { version, output: await runNodeOrBun(bun) };
    },
    chromium: runBrowser,
  };

  let failures = 0;
  let expected;
  for (const [name, run] of Object.entries(runtimes)) {
    try {
      const { version, output } = await run();
      if (output.length === 0) throw new Error("returned no output");
      expected ??= output;
      if (!output.equals(expected)) {
        let at = 0;
        while (output[at] === expected[at]) at++;
        const near = (b) => JSON.stringify(b.subarray(Math.max(0, at - 60), at + 60).toString("utf8"));
        throw new Error(`output differs from node at byte ${at}\n  node  ${near(expected)}\n  ${name}  ${near(output)}`);
      }
      console.log(`  ${name} ${version}: ${output.length} bytes`);
    } catch (e) {
      failures++;
      console.error(`FAIL ${name}: ${e?.message ?? e}`);
      if (expected === undefined) break; // nothing to compare the others with
    }
  }
  if (failures > 0) {
    console.error(`runtime-parity: ${failures} failure(s)`);
    process.exitCode = 1;
  } else {
    console.log(`runtime-parity: OK, identical on ${Object.keys(runtimes).join(", ")}`);
  }
}

// In the browser there is no `process`: the page calls runFixtures() itself.
if (typeof process !== "undefined") {
  if (process.argv[2] === "--emit") process.stdout.write(runFixtures());
  else await main();
}
