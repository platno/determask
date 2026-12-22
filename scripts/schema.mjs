#!/usr/bin/env node
/**
 * Generates packages/core/determask.schema.json (D20): JSON Schema 2020-12
 * (https://json-schema.org/draft/2020-12/json-schema-validation) for the
 * engine configuration, with the per-call options under `$defs`.
 *
 * Keys, types and descriptions are read from the TypeScript declarations;
 * defaults are the constants the code itself uses. An optional key with no
 * default stated here, or an entry here for a key that is gone, throws: the
 * schema cannot silently omit one.
 *
 * Run with `pnpm schema`, which builds first. The D20 claim test fails when
 * the committed file differs from what this generates.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const core = new URL("../packages/core/", import.meta.url);
const OUT = new URL("determask.schema.json", core);
const ENTITY_KEYS = { propertyNames: { pattern: "^[A-Z][A-Z0-9_]*$" } };
const SCORE = { minimum: 0, maximum: 1 };

/** Limits the code enforces at load, which the types cannot say. */
const LIMITS = {
  "EngineConfig.locales.primary": { minLength: 1 },
  "EngineConfig.thresholds.default": SCORE,
  "EngineConfig.thresholds.perEntity": { ...ENTITY_KEYS, additionalProperties: { type: "number", ...SCORE } },
  "MaskJsonOptions.knownValues": ENTITY_KEYS,
  "PatternRecognizerSpec.contextBoost": SCORE,
  "PatternRecognizerSpec.window": { type: "integer", minimum: 0 },
};

/** `code` holds the runtime exports of core's index and json modules. */
const defaultsOf = (code) => ({
  "EngineConfig.locales.also": [],
  "EngineConfig.thresholds": {},
  "EngineConfig.thresholds.default": code.DEFAULT_THRESHOLD,
  "EngineConfig.thresholds.perEntity": {},
  "MaskJsonOptions.keys": code.MASK_JSON_DEFAULTS.keys,
  "MaskJsonOptions.numbers": code.MASK_JSON_DEFAULTS.numbers,
  "MaskJsonOptions.maxDepth": code.MASK_JSON_DEFAULTS.maxDepth,
  "RestoreJsonOptions.strict": code.RESTORE_JSON_DEFAULTS.strict,
  "RestoreJsonOptions.maxDepth": code.RESTORE_JSON_DEFAULTS.maxDepth,
  // engine.ts holds these two inline; schema.test.ts checks them by behaviour.
  "RestoreOptions.strict": true,
  "RestoreOptions.format": "text",
  "PatternRecognizerSpec.contextBoost": code.DEFAULT_CONTEXT_BOOST,
  "PatternRecognizerSpec.window": code.DEFAULT_WINDOW,
});

/** Optional keys with no default value, and what leaving them out means. */
const NO_DEFAULT = {
  "EngineConfig.name": "No default: the engine has no name.",
  "EngineConfig.locales": "No default: every loaded recognizer runs.",
  "MaskJsonOptions.locale": "No default: the configuration's locales.primary, if any.",
  "MaskJsonOptions.knownValues": "No default: no known values are matched.",
  "MaskJsonOptions.documentId": "No default: recognizers are given no document id.",
};

/** The per-call options. A recognizer is code, so only its tunable numbers are listed. */
const DEFS = {
  MaskJsonOptions: undefined,
  RestoreJsonOptions: undefined,
  RestoreOptions: undefined,
  AnonymizeOptions: undefined,
  PatternRecognizerSpec: ["contextBoost", "window"],
};

export function buildSchema(code) {
  const declarations = new Map();
  for (const file of ["types.ts", "json.ts", "pattern.ts"]) {
    const text = readFileSync(new URL(`src/${file}`, core), "utf8");
    for (const node of ts.createSourceFile(file, text, ts.ScriptTarget.ES2023, true).statements) {
      if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) declarations.set(node.name.text, node);
    }
  }
  const defaults = defaultsOf(code);
  const unused = new Set([LIMITS, defaults, NO_DEFAULT].flatMap(Object.keys));

  // The `default` keyword states the default; prose repeating it could go stale.
  const describe = (node) => {
    const doc = ts.getTextOfJSDocComment(ts.getJSDocCommentsAndTags(node)[0]?.comment) ?? "";
    return doc.replace(/\s+/gu, " ").replace(/ ?\bDefault [\w.]+\.(?= |$)/u, "").replace(/ \(default\)/gu, "").trim();
  };
  const membersOf = (node) => [
    ...(node.heritageClauses ?? []).flatMap((h) => h.types.flatMap((t) => membersOf(declarations.get(t.expression.text)))),
    ...node.members,
  ];

  function objectOf(node, path, only) {
    const members = membersOf(node).filter((m) => only === undefined || only.includes(m.name.text));
    const required = members.filter((m) => m.questionToken === undefined).map((m) => m.name.text);
    return {
      type: "object",
      ...(only === undefined ? { additionalProperties: false } : {}),
      ...(required.length > 0 ? { required } : {}),
      properties: Object.fromEntries(members.map((m) => [m.name.text, propertyOf(m, `${path}.${m.name.text}`)])),
    };
  }

  function propertyOf(member, path) {
    for (const table of [LIMITS, defaults, NO_DEFAULT]) if (Object.hasOwn(table, path)) unused.delete(path);
    const schema = { ...schemaOf(member.type, path), ...LIMITS[path] };
    if (member.questionToken !== undefined) {
      if (defaults[path] !== undefined) schema.default = defaults[path];
      else if ("const" in schema) schema.default = schema.const; // the only value there is
      else if (NO_DEFAULT[path] === undefined) throw new Error(`schema: ${path} is optional and states no default`);
    }
    const description = [describe(member), NO_DEFAULT[path]].filter(Boolean).join(" ");
    return description === "" ? schema : { description, ...schema };
  }

  function schemaOf(type, path) {
    switch (type.kind) {
      case ts.SyntaxKind.StringKeyword:
        return { type: "string" };
      case ts.SyntaxKind.NumberKeyword:
        return { type: "number" };
      case ts.SyntaxKind.BooleanKeyword:
        return { type: "boolean" };
      case ts.SyntaxKind.LiteralType:
        return { const: JSON.parse(type.literal.getText()) };
      case ts.SyntaxKind.UnionType:
        return { enum: type.types.map((t) => schemaOf(t, path).const) };
      case ts.SyntaxKind.TypeOperator: // readonly T[]
        return schemaOf(type.type, path);
      case ts.SyntaxKind.ArrayType:
        return { type: "array", items: schemaOf(type.elementType, path) };
      case ts.SyntaxKind.TypeLiteral:
        return objectOf(type, path);
      case ts.SyntaxKind.TypeReference: {
        const name = type.typeName.getText();
        if (name === "Record") return { type: "object", additionalProperties: schemaOf(type.typeArguments[1], path) };
        const alias = declarations.get(name);
        if (alias !== undefined && ts.isTypeAliasDeclaration(alias)) return schemaOf(alias.type, path);
      }
    }
    throw new Error(`schema: ${path} has a type this generator does not know: ${type.getText()}`);
  }

  const definitionOf = (name, only) => {
    const node = declarations.get(name);
    const description = describe(node);
    return { ...(description === "" ? {} : { description }), ...objectOf(node, name, only) };
  };
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://raw.githubusercontent.com/platno/determask/main/packages/core/determask.schema.json",
    $comment: "Generated from the code by scripts/schema.mjs (pnpm schema). Do not edit.",
    title: "determask configuration",
    ...definitionOf("EngineConfig"),
    $defs: Object.fromEntries(Object.entries(DEFS).map(([name, only]) => [name, definitionOf(name, only)])),
  };
  if (unused.size > 0) throw new Error(`schema: no such key in the code: ${[...unused].join(", ")}`);
  return schema;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const code = { ...(await import(new URL("dist/index.js", core))), ...(await import(new URL("dist/json.js", core))) };
  writeFileSync(OUT, `${JSON.stringify(buildSchema(code), null, 2)}\n`);
  console.log("schema: wrote packages/core/determask.schema.json");
}
