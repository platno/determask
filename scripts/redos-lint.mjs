#!/usr/bin/env node
/**
 * Static ReDoS lint (R10, D5): every built-in pattern is PROVEN linear.
 *
 * `RegExp` backtracks, so searching a text costs one step per partial path
 * the pattern has over it, summed over every position a match may start at.
 * That sum is linear exactly when the pattern's automaton — with a loop in
 * front, for the search — is finitely ambiguous. It is not when some state q
 * and word w have
 *
 *   EDA  two different paths q –w→ q                      → exponential
 *   IDA  p –w→ p, p –w→ q and q –w→ q, with p ≠ q         → polynomial
 *
 * Criteria: A. Weber and H. Seidl, "On the degree of ambiguity of finite
 * automata", Theoretical Computer Science 88(2), 1991, pp. 325–349. Decided
 * on products of the automaton with itself, as in C. Allauzen, M. Mohri and
 * A. Rastogi, "General algorithms for testing the ambiguity of finite
 * automata", DLT 2008, LNCS 5257, pp. 108–120. Written from the papers.
 *
 * One refinement: a state that reaches the end of the pattern on the next
 * character cannot be part of a failing path, and a match that succeeds
 * consumes the text it read. That is why `www\.[^\s]*[^\s.]` is linear.
 *
 * ⛔ It errs towards failing a pattern. A lookaround it cannot decide may
 * pass or not, a backreference matches whatever its group can, a bound above
 * MAX_BOUND counts as no bound, and syntax it does not know is an error.
 * What it does not see is a large CONSTANT — `(?:a?){30}a{30}` is bounded in
 * the text length — which is what scripts/redos-timing.mjs is for. Patterns
 * only: regexes inside a custom recognizer's own code are not seen here.
 *
 *   node scripts/redos-lint.mjs             every pattern of every BUILT pack
 *   node scripts/redos-lint.mjs '<regex>'…  the given patterns
 */
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MAX_BOUND = 256; // a{0,5000} costs like a* on any text worth attacking
const MAX_STATES = 5_000;
const MAX_WORK = 2_000_000; // product states visited, per pattern

// ── parsing: the syntax of a `u` pattern, character sets kept as source ──────

const EMPTY = { type: "cat", items: [] };
const MAYBE = { type: "maybe" }; // an assertion that may pass or not

function parse(source) {
  new RegExp(source, "gu"); // throws on invalid syntax, so the parser need not
  const groups = new Map(); // number or name → node
  let at = 0;
  let count = 0;
  const eat = (re) => {
    re.lastIndex = at;
    const m = re.exec(source);
    if (m !== null) at = re.lastIndex;
    return m;
  };

  const alternatives = () => {
    const items = [sequence()];
    while (eat(/\|/y)) items.push(sequence());
    return items.length === 1 ? items[0] : { type: "alt", items };
  };
  const sequence = () => {
    const items = [];
    while (at < source.length && source[at] !== "|" && source[at] !== ")") items.push(quantified());
    return { type: "cat", items };
  };
  const quantified = () => {
    const item = atom();
    const m = eat(/(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})\??/y);
    if (m === null) return item;
    let min = m[1] ? Number(m[1] === "+") : Number(m[2]);
    let max = m[1] ? (m[1] === "?" ? 1 : Infinity) : m[3] ? (m[4] ? Number(m[4]) : Infinity) : min;
    if (max > MAX_BOUND) [min, max] = [Math.min(min, MAX_BOUND), Infinity];
    return { type: "repeat", item, min, max };
  };
  const close = (node) => {
    at++; // ")"
    return node;
  };
  const atom = () => {
    if (eat(/\^/y)) return { type: "start" };
    if (eat(/\$|\\[bB]/y)) return MAYBE;
    let m = eat(/\(\?(<?)([=!])/y);
    if (m !== null) return look(m[1] === "<", m[2] === "!", close(alternatives()));
    if (eat(/\(\?:/y)) return close(alternatives());
    m = eat(/\((?:\?<([^>=!]+)>|(?!\?))/y);
    if (m !== null) {
      const id = String(++count);
      const node = close(alternatives());
      groups.set(id, node);
      if (m[1]) groups.set(m[1], node);
      return node;
    }
    m = eat(/\\(?:([1-9]\d*)|k<([^>]+)>)/y);
    if (m !== null) return { type: "ref", id: m[1] ?? m[2] };
    m = eat(/\[(?:[^\]\\]|\\[^])*\]|\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|u[dD][89abAB]..\\u[dD][c-fC-F]..|u.{4}|x..|c.|[^])|[^(]/uy);
    if (m === null) throw new Error(`syntax the lint does not know at "${source.slice(at, at + 8)}"`);
    return { type: "set", source: m[0] };
  };
  const look = (behind, negative, node) => {
    if (unbounded(node)) throw new Error("an unbounded quantifier inside a lookaround");
    while (node.type === "cat" && node.items.length === 1) node = node.items[0];
    return behind && node.type === "set" ? { type: "behind", negative, source: node.source } : MAYBE;
  };
  // A backreference may stand for an unbounded group, so it counts as one.
  const unbounded = (n) =>
    n.type === "ref" || (n.type === "repeat" && (n.max === Infinity || unbounded(n.item))) || (n.items ?? []).some(unbounded);

  return { ast: alternatives(), groups };
}

// ── the alphabet: characters no set of the pattern tells apart are one ───────

let everyCharacter;
const edgeCache = new Map();
/** Every character where membership of `set` changes, over all of Unicode. */
function edges(set) {
  if (!edgeCache.has(set)) {
    everyCharacter ??= Array.from({ length: 0x110000 }, (_, c) => (c >= 0xd800 && c < 0xe000 ? "" : String.fromCodePoint(c))).join("");
    const change = new RegExp(`(?<=${set})(?!${set})|(?<!${set})(?=${set})`, "gu");
    const found = [];
    for (const { index } of everyCharacter.matchAll(change)) {
      if (index < everyCharacter.length) found.push(everyCharacter.codePointAt(index));
    }
    edgeCache.set(set, found);
  }
  return edgeCache.get(set);
}

function alphabet(sets) {
  const points = new Set([0, 0x21]); // "!" so a printable mismatch exists
  for (const set of sets) {
    if (/^[^\\.]$/u.test(set)) points.add(set.codePointAt(0)).add(set.codePointAt(0) + 1);
    else for (const p of edges(set)) points.add(p);
  }
  const tests = [...sets].map((set) => new RegExp(`^${set}$`, "u"));
  const letters = new Map(); // signature → representative, printable if there is one
  for (const p of [...points].sort((a, b) => a - b)) {
    if (p > 0x10ffff || (p >= 0xd800 && p < 0xe000)) continue;
    const ch = String.fromCodePoint(p);
    const signature = tests.map((t) => (t.test(ch) ? 1 : 0)).join("");
    const seen = letters.get(signature);
    if (seen === undefined || (seen < " " && ch >= " ")) letters.set(signature, ch);
  }
  const members = new Map(
    [...sets].map((set, i) => [set, [...letters.keys()].flatMap((s, letter) => (s[i] === "1" ? [letter] : []))]),
  );
  return { letters: [...letters.values()], members };
}

// ── the automaton ────────────────────────────────────────────────────────────

/**
 * States are (character position of the pattern, letter just read), so a
 * one-character lookbehind is decided exactly. Position 0 is the search loop.
 */
export function compile(source) {
  const { ast, groups } = parse(source);
  const free = [[]]; // node → [target, condition]: moves that read nothing
  const reads = []; // position → { set, to }
  const readsAt = [[]]; // node → positions
  const sets = new Set();
  const node = () => free.push([]) && readsAt.push([]) - 1;
  const read = (from, set) => {
    if (reads.length >= MAX_STATES) throw new Error(`more than ${MAX_STATES} states`);
    const to = node();
    readsAt[from].push(reads.push({ set, to }) - 1);
    return to;
  };
  const expanding = new Set();
  const build = (n, from) => {
    switch (n.type) {
      case "set":
        sets.add(n.source);
        return read(from, n.source);
      case "cat":
        return n.items.reduce((f, item) => build(item, f), from);
      case "alt": {
        const end = node();
        for (const item of n.items) {
          const start = node();
          free[from].push([start]);
          free[build(item, start)].push([end]);
        }
        return end;
      }
      case "repeat": {
        const end = node();
        let f = from;
        for (let i = 0; i < n.min; i++) f = build(n.item, f);
        free[f].push([end]);
        if (n.max === Infinity) {
          const loop = node();
          free[f].push([loop]);
          const back = build(n.item, loop);
          free[back].push([loop], [end]);
        }
        for (let i = n.min; i < n.max && n.max !== Infinity; i++) {
          const start = node();
          free[f].push([start]);
          f = build(n.item, start);
          free[f].push([end]);
        }
        return end;
      }
      case "ref": {
        const group = groups.get(n.id);
        if (group === undefined || expanding.has(n.id)) throw new Error(`backreference ${n.id} inside its own group`);
        expanding.add(n.id);
        const end = build({ type: "alt", items: [group, EMPTY] }, from);
        expanding.delete(n.id);
        return end;
      }
      default: {
        // start, behind, maybe: a move with a condition on the letter before
        if (n.type === "behind") sets.add(n.source);
        const to = node();
        free[from].push([to, n]);
        return to;
      }
    }
  };
  const ANY = "[^]";
  sets.add(ANY);
  const root = 0;
  free[read(root, ANY)].push([root]);
  const start = node();
  free[root].push([start]);
  const final = build(ast, start);

  const { letters, members } = alphabet(sets);
  const L = letters.length;
  const memberSets = new Map([...members].map(([set, list]) => [set, new Set(list)]));
  const hasRef = JSON.stringify(ast).includes('"type":"ref"');

  /** Every way to go on from `from` without reading: position → { ways, sure }. */
  const onwards = new Map();
  const goOn = (from, before) => {
    const key = from * (L + 1) + before + 1;
    if (onwards.has(key)) return onwards.get(key);
    const next = new Map();
    let ends = false;
    let steps = 0;
    const path = new Set();
    const walk = (at, sure) => {
      if (++steps > 100_000) throw new Error("too many empty paths");
      if (at === final && sure) ends = true;
      for (const position of readsAt[at]) {
        const seen = next.get(position);
        next.set(position, { ways: (seen?.ways ?? 0) + 1, sure: sure || (seen?.sure ?? false) });
      }
      path.add(at);
      for (const [to, condition] of free[at]) {
        if (path.has(to)) continue; // an empty iteration, which RegExp refuses too
        if (condition?.type === "start" && before !== -1) continue;
        if (condition?.type === "behind") {
          const inside = before !== -1 && memberSets.get(condition.source).has(before);
          if (inside === condition.negative) continue;
        }
        walk(to, sure && condition?.type !== "maybe");
      }
      path.delete(at);
    };
    walk(from, !hasRef);
    const result = { next, ends };
    onwards.set(key, result);
    return result;
  };

  /** state → [{ letter, to: [[state, ways]…], ends }]; `ends`: the match can end right after it. */
  const moveCache = new Map();
  const movesFrom = (from, before) => {
    const byLetter = new Map();
    for (const [position, { ways, sure }] of goOn(from, before).next) {
      const { set, to } = reads[position];
      for (const letter of members.get(set)) {
        let move = byLetter.get(letter);
        if (move === undefined) byLetter.set(letter, (move = { letter, to: [], ends: false }));
        move.to.push([position * L + letter, ways]);
        if (sure && goOn(to, letter).ends) move.ends = true;
      }
    }
    return byLetter;
  };
  const moves = (state) => {
    if (!moveCache.has(state)) moveCache.set(state, movesFrom(reads[Math.floor(state / L)].to, state % L));
    return moveCache.get(state);
  };
  return { ast, letters, L, size: reads.length * L, initial: movesFrom(root, -1), moves };
}

// ── graph helpers ────────────────────────────────────────────────────────────

/** Tarjan's strongly connected components, iterative: node → component number. */
function components(roots, successors, spend) {
  const index = new Map();
  const low = new Map();
  const component = new Map();
  const stack = [];
  let count = 0;
  const open = (n) => {
    spend();
    index.set(n, index.size);
    low.set(n, index.get(n));
    stack.push(n);
    return { n, next: successors(n)[Symbol.iterator]() };
  };
  for (const root of roots) {
    if (index.has(root)) continue;
    const calls = [open(root)];
    while (calls.length > 0) {
      const { n, next } = calls[calls.length - 1];
      const { value: to, done } = next.next();
      if (!done) {
        if (!index.has(to)) calls.push(open(to));
        else if (!component.has(to)) low.set(n, Math.min(low.get(n), index.get(to)));
        continue;
      }
      calls.pop();
      if (calls.length > 0) {
        const parent = calls[calls.length - 1].n;
        low.set(parent, Math.min(low.get(parent), low.get(n)));
      }
      if (low.get(n) === index.get(n)) {
        let member;
        do component.set((member = stack.pop()), count);
        while (member !== n);
        count++;
      }
    }
  }
  return component;
}

/** The shortest word from one node to another; `step(n)` yields [letter, node], letter -1 reading nothing. */
function word(from, to, step, letters) {
  const came = new Map([[from, null]]);
  const queue = [from];
  for (const n of queue) {
    for (const [letter, next] of step(n)) {
      if (next === to) {
        let text = letters[letter] ?? "";
        for (let back = came.get(n); back !== null; back = came.get(back[1])) text = (letters[back[0]] ?? "") + text;
        return text;
      }
      if (!came.has(next)) {
        came.set(next, [letter, n]);
        queue.push(next);
      }
    }
  }
  return "";
}

// ── the analysis ─────────────────────────────────────────────────────────────

/**
 * Every ambiguity of a compiled pattern, as { kind, prefix, pump }: the text
 * prefix + pump × n is the attack. With `all`, also those the refinement above
 * excuses — no fault, but the hardest inputs there are for the timing gate.
 */
export function ambiguities({ letters, size, initial, moves }, { all = false } = {}) {
  let work = 0;
  const spend = () => {
    if (++work > MAX_WORK) throw new Error("too large to prove linear");
  };
  const found = [];
  const START = -1;
  const from = (s) => (s === START ? initial : moves(s));
  function* step(s) {
    for (const { letter, to } of from(s).values()) for (const [t] of to) yield [letter, t];
  }
  const next = (s) => [...step(s)].map(([, t]) => t);

  const component = components([START], next, spend);
  const cycles = new Map(); // component → its states, if it has a loop
  for (const [s, c] of component) {
    if (cycles.has(c)) cycles.get(c).push(s);
    else if (next(s).some((t) => component.get(t) === c)) cycles.set(c, [s]);
  }
  const report = (kind, state, pump) => found.push({ kind, prefix: word(START, state, step, letters), pump });

  // EDA: in the product of a loop with itself, a cycle through (q, q) that
  // leaves the diagonal, or that takes a step two ways.
  for (const [c, states] of cycles) {
    const pair = (u, v) => u * size + v;
    function* pairStep(n) {
      const [u, v] = [Math.floor(n / size), n % size];
      for (const [letter, mu] of moves(u)) {
        const mv = moves(v).get(letter);
        if (mv === undefined || (!all && (mu.ends || mv.ends))) continue;
        for (const [a, ways] of mu.to) {
          if (component.get(a) !== c) continue;
          for (const [b] of mv.to) if (component.get(b) === c) yield [letter, pair(a, b), u === v && a === b && ways > 1];
        }
      }
    }
    const pairs = components(states.map((s) => pair(s, s)), (n) => [...pairStep(n)].map(([, t]) => t), spend);
    const diagonal = new Map(states.map((s) => [pairs.get(pair(s, s)), s]));
    for (const [n, k] of pairs) {
      const q = diagonal.get(k);
      if (q === undefined) continue;
      const home = pair(q, q);
      const split = Math.floor(n / size) !== n % size;
      const twice = [...pairStep(n)].find(([, t, two]) => two && pairs.get(t) === k);
      if (!split && twice === undefined) continue;
      const via = split ? [word(home, n, pairStep, letters), word(n, home, pairStep, letters)] : [
        n === home ? "" : word(home, n, pairStep, letters),
        letters[twice[0]],
        twice[1] === home ? "" : word(twice[1], home, pairStep, letters),
      ];
      report("exponential", q, via.join(""));
      break;
    }
  }

  // IDA: in the triple product, a cycle through a (p, q, q) → (p, p, q) edge,
  // for p and q in different loops (in the same loop it would be an EDA).
  const reaches = new Map(); // component → the states that lead to it
  for (const c of cycles.keys()) reaches.set(c, new Set());
  const before = new Map();
  for (const s of component.keys()) for (const t of next(s)) before.set(t, [...(before.get(t) ?? []), s]);
  for (const [c, states] of cycles) {
    const seen = reaches.get(c);
    const queue = [...states];
    for (const s of queue) {
      if (seen.has(s)) continue;
      seen.add(s);
      queue.push(...(before.get(s) ?? []));
    }
  }
  for (const [pc, ps] of cycles) {
    for (const [qc, qs] of cycles) {
      if (pc === qc || !reaches.get(qc).has(ps[0])) continue;
      const lead = reaches.get(qc);
      const triple = (a, b, c) => (a * size + b) * size + c;
      const split = (n) => [Math.floor(n / size / size), Math.floor(n / size) % size, n % size];
      function* tripleStep(n) {
        const [a, b, c] = split(n);
        for (const [letter, mc] of moves(c)) {
          if (!all && mc.ends) continue;
          const [ma, mb] = [moves(a).get(letter), moves(b).get(letter)];
          if (ma === undefined || mb === undefined) continue;
          for (const [x] of ma.to) {
            if (component.get(x) !== pc) continue;
            for (const [y] of mb.to) {
              if (!lead.has(y)) continue;
              for (const [z] of mc.to) if (component.get(z) === qc) yield [letter, triple(x, y, z)];
            }
          }
        }
        if (b === c) yield [-1, triple(a, a, c)];
      }
      const L = letters.length;
      const roots = ps.flatMap((p) => qs.filter((q) => q % L === p % L).map((q) => triple(p, p, q)));
      const triples = components(roots, (n) => [...tripleStep(n)].map(([, t]) => t), spend);
      for (const [n, k] of triples) {
        const [p, b, q] = split(n);
        const home = triple(p, p, q);
        if (b !== q || triples.get(home) !== k) continue;
        report("polynomial", p, word(home, n, tripleStep, letters));
        break;
      }
    }
  }
  return found;
}

/** Why `source` is not proven linear, or undefined when it is. */
export function lint(source) {
  try {
    const [worst] = ambiguities(compile(source));
    if (worst === undefined) return undefined;
    return `${worst.kind} backtracking on ${JSON.stringify(worst.prefix)} + ${JSON.stringify(worst.pump)} × n`;
  } catch (error) {
    return `not proven linear — ${error.message}`;
  }
}

// ── the patterns under test, shared with the timing gate ─────────────────────

/**
 * The regexes given on the command line or, without any, every pattern of
 * every built pack. A pack that is not built, or a recognizer that does not
 * say what it runs, throws: a gate must not pass what it never saw.
 */
export async function patternsUnderTest(args) {
  if (args.length > 0) return args.map((regex) => ({ where: JSON.stringify(regex), regex }));
  const packagesDir = fileURLToPath(new URL("../packages/", import.meta.url));
  const isPack = (v) => v && typeof v === "object" && typeof v.id === "string" && Array.isArray(v.recognizers);
  const patterns = [];
  for (const pkg of readdirSync(packagesDir).filter((name) => name.startsWith("pack-"))) {
    const entry = join(packagesDir, pkg, "dist", "index.js");
    if (!existsSync(entry)) throw new Error(`${pkg} is not built: run pnpm build first`);
    const packs = Object.values(await import(pathToFileURL(entry).href)).filter(isPack);
    if (packs.length === 0) throw new Error(`${pkg} exports no pack`);
    for (const pack of packs) {
      for (const recognizer of pack.recognizers) {
        if (!recognizer.patterns?.length) throw new Error(`${pack.id}/${recognizer.id} exposes no patterns`);
        for (const { name, regex } of recognizer.patterns) {
          patterns.push({ where: `${pack.id}/${recognizer.id} ${name}`, regex });
        }
      }
    }
  }
  return patterns;
}

/** Run `gate` on every pattern under test, report, and set the exit code. */
export async function run(name, gate) {
  const patterns = await patternsUnderTest(process.argv.slice(2));
  let failed = 0;
  for (const { where, regex } of patterns) {
    const why = gate(regex);
    if (why === undefined) continue;
    failed++;
    console.error(`REDOS ${where}: ${why}`);
  }
  console.log(`${name}: ${patterns.length} pattern(s) checked, ${failed} failed`);
  if (failed > 0 || patterns.length === 0) process.exitCode = 1;
}

/** Is the module at `url` the script node was started with? */
export const isMain = (url) => process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(url);

if (isMain(import.meta.url)) await run("redos-lint", lint);
