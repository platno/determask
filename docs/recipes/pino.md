# Mask pino logs with determask

[`examples/pino/mask-line.ts`](../../examples/pino/mask-line.ts) is a
[pino](https://github.com/pinojs/pino) hook that masks the values in each
log entry with `maskJson` before it is written. Copy the file into your
project.

**determask does not find secrets such as passwords or API keys.** It finds
personal data. Keep secrets out of logs yourself, for example with pino's
[`redact`](https://github.com/pinojs/pino/blob/main/docs/redaction.md)
option, which works alongside this hook.

**It needs pino 9.6 or later.** Older versions ignore `hooks.streamWrite`
without an error and write every entry unmasked. Pin the version.

```ts
import { createEngine } from "@platno/determask-core";
import { corePack } from "@platno/determask-pack-core";
import { viPack } from "@platno/determask-pack-vi";
import pino from "pino";
import { createMaskLine } from "./mask-line.js";

const engine = createEngine({ configVersion: 1 }, { packs: [corePack, viPack] });
const logger = pino({ hooks: { streamWrite: createMaskLine(engine) } });

logger.info({ card: "4111 1111 1111 1111" }, "payment by jane.doe@example.com");
// {"level":30,…,"card":"⟦CREDIT_CARD_1⟧","msg":"payment by ⟦EMAIL_ADDRESS_1⟧"}
```

## What it does

- **The whole entry.** The hook gets the finished JSON line, so the message,
  the merged object, child logger bindings, `mixin`, serializers' output and
  errors with their stacks are all masked. Child loggers inherit it.
- **One-way.** Each line has its own placeholder map, which is dropped.
  `⟦EMAIL_ADDRESS_1⟧` in two lines may be two different addresses.
- **Fails closed.** When masking cannot complete — a recognizer that throws,
  text that already looks like a placeholder, a line that is not JSON, two
  keys that mask to the same text — this is written instead of the entry:

  ```json
  {"level":50,"time":1798291427742,"msg":"log entry withheld: masking failed"}
  ```

  It holds nothing from the entry and not the error, whose message may quote
  the entry. It always uses these field names, whatever your `messageKey`,
  `timestamp` or level formatter say. Watch for it.
- **pino's `time` is kept** when it is a number within a minute of now. Any
  other value is masked like the rest, including a number that passes an ID
  check, such as an older timestamp of your own.

## What it does not do

- **It finds only what your packs find.** `pack-core` gives e-mail, URL, IP,
  card and IBAN; add the locale packs your users need. Names are not detected
  yet.
- **Only what pino writes through the hook.** `console.log`, another logger
  and uncaught exception output go out as they are. So does anything a custom
  destination reads from pino's `lastObj` or `lastMsg` metadata instead of
  the line.
- **Cost.** Every line written is parsed, masked and serialized again, on the
  thread that logs. Measure it on your own log volume.

[`mask-line.test.ts`](../../examples/pino/mask-line.test.ts) runs the hook on
lines copied from pino 10.4.0's output. pino is not a dependency of this
repository, so the test suite does not run pino itself.
