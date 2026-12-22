#!/usr/bin/env node
/**
 * Throughput of re2js (user patterns, R11) against the native engine
 * (gated built-in patterns), on the core fixtures: the embedded examples of
 * every pack-core recognizer, folded as the engine folds them and repeated.
 *
 * Both engines run the same pattern on the same text and must report the
 * same matches; a difference fails the run. A pattern re2js cannot run
 * (lookahead, backreference) is listed as skipped. The figures are the
 * median of several passes, and informative: no threshold is enforced.
 *
 * `pnpm bench` builds first, then runs this file.
 */
import { foldText } from "../packages/core/dist/index.js";
import { linearPattern, nativePattern } from "../packages/core/dist/re2.js";
import { corePack } from "../packages/pack-core/dist/index.js";

const UNITS = 500_000; // UTF-16 code units per pass
const PASSES = 9;

const examples = corePack.recognizers.flatMap((r) => [...r.examples.match, ...r.examples.noMatch]);
const unit = foldText(examples.join("\n").replace(/[⟪⟫]/gu, "") + "\n").text;
const text = unit.repeat(Math.ceil(UNITS / unit.length));

/** Median MB/s (1 MB = 10^6 code units) and the matches, after one warm-up pass. */
function measure(pattern) {
  const matches = JSON.stringify([...pattern.findAll(text)]);
  const times = Array.from({ length: PASSES }, () => {
    const t0 = performance.now();
    for (const _ of pattern.findAll(text));
    return performance.now() - t0;
  }).sort((a, b) => a - b);
  const ms = times[PASSES >> 1];
  return { ms, rate: text.length / 1000 / ms, matches };
}

console.log(`bench-re2: ${examples.length} fixtures, ${text.length} code units, median of ${PASSES}, node ${process.versions.node}`);
const total = { native: 0, re2: 0 };
let compared = 0;
let failed = 0;
for (const recognizer of corePack.recognizers) {
  for (const { name, regex } of recognizer.patterns) {
    const label = `${recognizer.id} ${name}`.padEnd(30);
    let linear;
    try {
      linear = linearPattern(regex);
    } catch {
      console.log(`  ${label} skipped: re2js cannot run it`);
      continue;
    }
    const native = measure(nativePattern(regex));
    const re2 = measure(linear);
    if (native.matches !== re2.matches) {
      failed++;
      console.error(`  ${label} FAIL: the engines disagree on the matches`);
      continue;
    }
    compared++;
    total.native += native.ms;
    total.re2 += re2.ms;
    console.log(
      `  ${label} native ${native.rate.toFixed(0).padStart(5)} MB/s   re2js ${re2.rate.toFixed(1).padStart(6)} MB/s   ${(re2.ms / native.ms).toFixed(1)}x slower`,
    );
  }
}
console.log(`bench-re2: ${compared} pattern(s) compared, re2js takes ${(total.re2 / total.native).toFixed(1)}x the native time overall`);
if (failed > 0 || compared === 0) process.exit(1);
