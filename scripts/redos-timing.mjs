#!/usr/bin/env node
/**
 * ReDoS timing gate (R10, D5): every built-in pattern, run by the real
 * RegExp engine on hostile inputs of n and 4n characters.
 *
 * The inputs are built for each pattern from its own automaton (see
 * `attacks`), plus a few that suit any pattern. A pattern fails when
 * t(4n)/t(n) > 10 with t(n) above the noise floor (linear is about 4,
 * quadratic about 16), when t(4n) > 1500 ms — agent-redact's thresholds —
 * or when it does not finish at all.
 *
 * It backs up scripts/redos-lint.mjs, which proves patterns linear on a
 * model: this gate has no model of RegExp to get wrong, and it also sees a
 * constant too large to live with.
 *
 * ⛔ A runaway regex cannot be interrupted from the thread it runs on: a
 * timer read after `exec()` returns never fires (failure F9). So each
 * pattern is timed in its own child process, which is killed at the
 * deadline. Patterns run as the engine runs them, with the "gu" flags.
 *
 *   node scripts/redos-timing.mjs             every pattern of every BUILT pack
 *   node scripts/redos-timing.mjs '<regex>'…  the given patterns
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ambiguities, compile, isMain, run } from "./redos-lint.mjs";

const N = 5_000; // characters
const DEADLINE_MS = 5_000; // per pattern, all inputs together
const NOISE_MS = 1;

/** Long runs of what identifiers are made of, each ending in a mismatch. */
const GENERIC = ["0", "a", "0 ", "a0.", "1."].map((pump) => ({ prefix: "", pump, end: "!" }));

/**
 * Inputs prefix + pump × n + end, built for one pattern:
 *
 * - every ambiguity of its automaton, also those the lint can excuse;
 * - the longest and the shortest text it is made of (an unbounded loop taken
 *   a few times): repeated whole, cut one character short, and with that one
 *   replaced, so the most work is done and thrown away at every start;
 * - each of its unbounded loops, entered once and then repeated, and
 *   re-entered from the start of the pattern every time.
 */
export function attacks(source) {
  const automaton = compile(source);
  const { ast, letters } = automaton;
  const found = [];
  const add = (prefix, pump) => {
    if (pump !== "") for (const end of ["", "!", "\n"]) found.push({ prefix, pump, end });
  };

  for (const { prefix, pump } of ambiguities(automaton, { all: true })) add(prefix, pump);

  const letterOf = (set) => letters.find((ch) => new RegExp(`^${set}$`, "u").test(ch)) ?? "";
  const sample = (n, long, before) => {
    switch (n.type) {
      case "set":
        return letterOf(n.source);
      case "cat":
        return n.items.reduce((text, item) => text + sample(item, long, before + text), "");
      case "alt":
        return n.items
          .map((item) => sample(item, long, before))
          .reduce((a, b) => (b.length > a.length === long ? b : a));
      case "repeat": {
        const once = sample(n.item, long, before);
        if (n.max === Infinity) {
          add(before, once);
          add("", before + once);
        }
        return once.repeat(!long ? n.min : n.max === Infinity ? n.min + 3 : n.max);
      }
      default:
        return ""; // assertions read nothing; a backreference is left out
    }
  };
  for (const long of [true, false]) {
    const whole = sample(ast, long, "");
    const cut = [...whole].slice(0, -1).join("");
    for (const pump of [whole, cut, `${cut}!`, `${cut}\n`]) add("", pump);
  }
  return found;
}

// ── child: time one pattern until an input fails, print why as JSON ──────────
function probe({ source, inputs }) {
  const re = new RegExp(source, "gu");
  const time = (input, runs) => {
    let best = Infinity;
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      re.lastIndex = 0;
      for (let m = re.exec(input); m !== null; m = re.exec(input)) if (m[0] === "") re.lastIndex++;
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  for (const { prefix, pump, end } of inputs) {
    const make = (n) => prefix + pump.repeat(Math.ceil(n / pump.length)) + end;
    time(make(N / 10), 2); // warm up: RegExp compiles to machine code on its second run
    const t1 = time(make(N), 3);
    const t4 = time(make(4 * N), 1);
    if (t4 > 1500 || (t1 > NOISE_MS && t4 / t1 > 10)) {
      const shown = pump.length > 40 ? `${pump.slice(0, 40)}…` : pump;
      return `t(n)=${t1.toFixed(1)}ms t(4n)=${t4.toFixed(1)}ms on ${JSON.stringify(prefix)} + ${JSON.stringify(shown)} × n`;
    }
  }
  return null;
}

/** Why `source` fails the gate, or undefined when it passes. */
export function timing(source) {
  let inputs;
  try {
    inputs = [...attacks(source), ...GENERIC];
  } catch (error) {
    return `no hostile input could be built — ${error.message}`;
  }
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--probe"], {
    input: JSON.stringify({ source, inputs }),
    timeout: DEADLINE_MS,
    killSignal: "SIGKILL",
    encoding: "utf8",
  });
  if (child.signal) return `did not finish within ${DEADLINE_MS} ms — catastrophic backtracking`;
  if (child.status !== 0) return `probe failed — ${child.error?.message ?? child.stderr.trim()}`;
  return JSON.parse(child.stdout) ?? undefined;
}

if (isMain(import.meta.url)) {
  if (process.argv[2] === "--probe") process.stdout.write(JSON.stringify(probe(JSON.parse(readFileSync(0, "utf8")))));
  else await run("redos-timing", timing);
}
