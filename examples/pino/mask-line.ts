/**
 * Mask pino log entries before they are written.
 *
 *   const logger = pino({ hooks: { streamWrite: createMaskLine(engine) } });
 *
 * `hooks.streamWrite` (pino 9.6 or later) receives each entry already
 * serialized to one JSON line: message, merged object, child bindings,
 * mixin and serialized errors included. The line is parsed, masked with
 * maskJson and serialized again. Masking is one-way: the map is dropped.
 *
 * Fails closed: if masking cannot complete, a line that says the entry was
 * withheld is written instead. It holds nothing from the entry, and not the
 * error either, whose message may quote the entry. The hook never throws.
 *
 * pino's own `time` is kept: some 13-digit millisecond clocks pass an ID
 * checksum (pack-sr's JMBG). Only a number within a minute of now is kept,
 * so a card or ID number logged under `time` is still masked.
 *
 * See docs/recipes/pino.md. determask does NOT find passwords, API keys or
 * other secrets.
 */
import { maskJson, type Engine } from "@platno/determask-core";

export function createMaskLine(engine: Engine): (line: string) => string {
  return (line) => {
    try {
      const entry = JSON.parse(line) as { time?: unknown };
      const masked = maskJson(engine, entry).value as { time?: unknown };
      if (typeof entry.time === "number" && Math.abs(Date.now() - entry.time) < 60_000) masked.time = entry.time;
      return `${JSON.stringify(masked)}\n`;
    } catch {
      return `${JSON.stringify({ level: 50, time: Date.now(), msg: "log entry withheld: masking failed" })}\n`;
    }
  };
}
