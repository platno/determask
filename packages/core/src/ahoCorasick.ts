/**
 * Multi-needle matching (D6): every occurrence of every needle in one pass
 * over the text, whatever the number of needles.
 *
 * Written from the paper: A. V. Aho and M. J. Corasick, "Efficient string
 * matching: an aid to bibliographic search", Communications of the ACM
 * 18(6), 1975, pp. 333–340, https://doi.org/10.1145/360825.360855 — its
 * goto, failure and output functions. Outputs are linked rather than
 * copied, so needles that are suffixes of each other cost no extra memory.
 *
 * The automaton steps by CODE POINT, so a match never starts or ends inside
 * a surrogate pair; the offsets it reports are UTF-16 units of the text it
 * scanned, as everywhere else (D3). It knows nothing about folding: callers
 * pass folded needles and the folded view, and map offsets back.
 */
import { ConfigError } from "./errors.js";
import { foldValue } from "./fold.js";

/** [needle index, start, end) in UTF-16 units of the scanned text. */
export type Occurrence = readonly [id: number, start: number, end: number];

class State {
  readonly next = new Map<number, State>();
  /** The needles that end exactly here. */
  readonly ids: number[] = [];
  /** The state for the longest proper suffix that is also a prefix of a needle. */
  fail: State;
  /** The nearest state on the fail chain where a needle ends. */
  output: State | undefined;
  constructor(root?: State) {
    this.fail = root ?? this;
  }
}

/** The goto function, falling back along the fail chain to the root. */
function step(from: State, codePoint: number, root: State): State {
  let state = from;
  while (state !== root && !state.next.has(codePoint)) state = state.fail;
  return state.next.get(codePoint) ?? root;
}

/**
 * Compile `needles` once; the result finds every occurrence of each in a
 * text, overlapping and nested ones included, ordered by where they end.
 * An empty needle occurs nowhere.
 */
export function ahoCorasick(needles: readonly string[]): (text: string) => Occurrence[] {
  const root = new State();
  needles.forEach((needle, id) => {
    let state = root;
    for (const ch of needle) {
      const codePoint = ch.codePointAt(0) as number;
      let next = state.next.get(codePoint);
      if (next === undefined) state.next.set(codePoint, (next = new State(root)));
      state = next;
    }
    if (state !== root) state.ids.push(id);
  });

  // Breadth first: a state's fail state is shallower, so it is already done.
  const queue = [root];
  for (const state of queue) {
    for (const [codePoint, next] of state.next) {
      if (state !== root) next.fail = step(state.fail, codePoint, root);
      next.output = next.fail.ids.length > 0 ? next.fail : next.fail.output;
      queue.push(next);
    }
  }

  return (text) => {
    const found: Occurrence[] = [];
    let state = root;
    for (let i = 0; i < text.length; ) {
      const codePoint = text.codePointAt(i) as number;
      i += codePoint > 0xffff ? 2 : 1;
      state = step(state, codePoint, root);
      for (let end: State | undefined = state; end !== undefined; end = end.output) {
        for (const id of end.ids) found.push([id, i - (needles[id] as string).length, i]);
      }
    }
    return found;
  };
}

/**
 * The keyword prefilter (D6): given one keyword list per gated group (a
 * dictionary, a context-gated recognizer), tell which groups a folded text
 * can concern at all, in one pass for all of them.
 *
 * It only ever errs towards running a group: keywords count anywhere, even
 * inside a longer word, and a group without keywords always runs. A keyword
 * that folds to nothing could never open its gate, so it refuses to load.
 */
export function keywordPrefilter(groups: readonly (readonly string[])[]): (folded: string) => Set<number> {
  const owners: number[] = [];
  const keywords: string[] = [];
  const ungated: number[] = [];
  groups.forEach((group, index) => {
    if (group.length === 0) ungated.push(index);
    for (const word of group) {
      const keyword = foldValue(word);
      if (keyword.length === 0) throw new ConfigError(`keyword prefilter: a keyword of group ${index} folds to nothing`);
      owners.push(index);
      keywords.push(keyword);
    }
  });
  const find = ahoCorasick(keywords);
  return (folded) => new Set([...ungated, ...find(folded).map(([id]) => owners[id] as number)]);
}
