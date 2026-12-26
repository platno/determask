/**
 * Streaming restore: an LLM or MT response arrives in chunks, and a
 * placeholder can be split across them ("⟦PERS" + "ON_1⟧"). The restorer
 * releases text as soon as it is safe and holds back a trailing fragment
 * that could still grow into a placeholder.
 *
 * The guarantees are restore()'s, chunk by chunk: the concatenated output
 * equals `engine.restore(wholeText, map, options)` for any chunking, and in
 * strict mode (the default) a placeholder-shaped token not in the map
 * throws as soon as it is complete. A stream that ends inside a fragment
 * throws too, rather than flushing a half placeholder as text.
 *
 * With format "json" a bracket may also arrive as its JSON escape (`\u27e6`,
 * `\u27e7`), itself split anywhere, so an unfinished escape is held too.
 *
 * Not caught here: placeholders the model altered ("⟦ PERSON_1 ⟧",
 * "[PERSON_1]"). They are not placeholder-shaped, so they pass through as
 * text; the post-LLM validator (M3) is what reports them.
 */
import { RestoreError } from "./errors.js";
import type { Engine, RestoreOptions } from "./types.js";

/** The longest fragment held back, unless the map holds a longer placeholder. */
export const STREAM_HOLD_LIMIT = 256;

/** A last fragment that could still become `⟦ENTITY_n⟧` (an entity id starts with a letter). */
const PARTIAL = /⟦(?:[A-Z][A-Z0-9_]*)?$/gu;

/**
 * The same in JSON text: either bracket may be an escape, and the last one
 * unfinished. As in restore(), an escaped backslash is stepped over; only the
 * first half of one is ever held, so released text never splits a pair.
 */
const JSON_PARTIAL =
  /\\\\|(?:⟦|\\u27[eE]6)(?:[A-Z][A-Z0-9_]*(?:\\(?:u(?:2(?:7[eE]?)?)?)?)?)?$|\\(?:u(?:2(?:7[eE]?)?)?)?$/gu;

/** How much longer a placeholder is with both brackets escaped. */
const ESCAPES_LENGTH = 2 * ("\\u27e6".length - "⟦".length);

/** Where the text to hold back starts; the text's length if there is none. */
function holdFrom(text: string, partial: RegExp, limit: number): number {
  for (const { 0: fragment, index } of text.matchAll(partial)) {
    if (fragment === "\\\\") continue;
    if (fragment.length < limit) return index;
    // Too long for a placeholder, but an unfinished escape at its end can
    // still open one.
    const escape = fragment.lastIndexOf("\\");
    if (escape > 0) return index + escape;
  }
  return text.length;
}

export interface StreamRestorer {
  /** The restored text that is safe to emit now; may be "". */
  push(chunk: string): string;
  /** The rest, at end of stream. Strict: throws if a placeholder was left open. */
  end(): string;
}

export function createStreamRestorer(
  engine: Engine,
  map: Record<string, string>,
  options: RestoreOptions = {},
): StreamRestorer {
  const strict = options.strict ?? true;
  const [partial, extra] = options.format === "json" ? [JSON_PARTIAL, ESCAPES_LENGTH] : [PARTIAL, 0];
  const limit = Object.keys(map).reduce((n, token) => Math.max(n, token.length + extra), STREAM_HOLD_LIMIT);
  let held = "";
  let ended = false;
  const release = (text: string): string => (text === "" ? "" : engine.restore(text, map, options));

  return {
    push(chunk) {
      if (ended) throw new RestoreError("push() after end()");
      const text = held + chunk;
      const at = holdFrom(text, partial, limit);
      held = text.slice(at);
      return release(text.slice(0, at));
    },
    end() {
      if (ended) return "";
      ended = true;
      const rest = held;
      held = "";
      if (rest !== "" && strict) {
        throw new RestoreError(`stream ended inside a placeholder: ${JSON.stringify(rest)}`);
      }
      return rest;
    },
  };
}
