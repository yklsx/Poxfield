import { emitJsonSchemaStaticType as emitHistoricalJsonSchemaStaticType } from "./request-static-types";
// Versioned structural sharing for new response schemas; v1 remains byte-exact.
/** A deterministic static projection. Runtime schema/reference validation remains mandatory. */
export const REQUEST_STATIC_TYPES_VERSION = "request-static-types@2";
const allowed = new Set(["$schema", "$id", "$defs", "$ref", "title", "description", "default", "examples", "deprecated", "readOnly", "writeOnly", "type", "const", "enum", "anyOf", "oneOf", "allOf", "not", "properties", "required", "additionalProperties", "items", "prefixItems", "minItems", "maxItems", "uniqueItems", "minLength", "maxLength", "pattern", "format", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minProperties", "maxProperties"]);
type Schema = Record<string, unknown>;
function object(value: unknown): Schema {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Unsupported static schema grammar object.");
  return value as Schema;
}
function literal(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`;
  return `{ ${Object.entries(object(value)).map(([key, value]) => `${JSON.stringify(key)}: ${literal(value)}`).join("; ")} }`;
}
function bound(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Unsupported static schema array bounds.");
  return value;
}
export function emitSharedJsonSchemaStaticType(raw: unknown, budget = { maximumNodes: 50000, maximumCharacters: 1000000 }) {
  let nodes = 0, characters = 0, next = 0;
  const declarations: string[] = [], active = new Set<object>(), shared = new Map<string, string>();
  function resolve(reference: string): unknown {
    if (!reference.startsWith("#/")) throw new Error("Unsupported external or recursive root reference.");
    let value: unknown = raw;
    for (const token of reference.slice(2).split("/")) {
      const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
      if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) throw new Error("Unresolved local schema reference.");
      value = (value as Schema)[key];
    }
    return value;
  }
  function emit(value: unknown): string {
    if (++nodes > budget.maximumNodes) throw new Error("Static type node budget exceeded.");
    if (value === true) return "unknown";
    if (value === false) return "never";
    const schema = object(value);
    if (active.has(schema)) throw new Error("Static schema reference cycle is unsupported.");
    for (const key of Object.keys(schema)) if (!allowed.has(key)) throw new Error(`Unsupported static schema grammar: ${key}`);
    const schemaKey = JSON.stringify(schema), existing = shared.get(schemaKey);
    if (existing) return existing;
    active.add(schema);
    const name = `Static${next++}`;
    let expression: string;
    if (schema.not !== undefined) {
      if (Object.keys(object(schema.not)).length !== 0) throw new Error("Unsupported nontrivial schema negation grammar.");
      expression = "never";
    } else if (typeof schema.$ref === "string") expression = emit(resolve(schema.$ref));
    else if (Object.hasOwn(schema, "const")) expression = literal(schema.const);
    else if (Array.isArray(schema.enum)) expression = schema.enum.length ? schema.enum.map(literal).join(" | ") : "never";
    else if (schema.anyOf || schema.oneOf || schema.allOf) {
      const variants = schema.anyOf ?? schema.oneOf ?? schema.allOf;
      if (!Array.isArray(variants) || !variants.length) throw new Error("Unsupported empty schema alternatives.");
      expression = variants.map((variant) => `(${emit(variant)})`).join(schema.allOf ? " & " : " | ");
    } else if (Array.isArray(schema.type)) expression = schema.type.map((type) => emit({ ...schema, type })).join(" | ");
    else if (schema.type === "string") expression = "string";
    else if (schema.type === "number" || schema.type === "integer") expression = "number";
    else if (schema.type === "boolean") expression = "boolean";
    else if (schema.type === "null") expression = "null";
    else if (schema.type === "object" || schema.properties || schema.additionalProperties !== undefined) {
      const properties = schema.properties === undefined ? {} : object(schema.properties);
      const required = schema.required === undefined ? [] : schema.required;
      if (!Array.isArray(required) || required.some((key) => typeof key !== "string" || !Object.hasOwn(properties, key))) throw new Error("Unsupported required property grammar.");
      const fields = Object.keys(properties).sort().map((key) => `${JSON.stringify(key)}${required.includes(key) ? "" : "?"}: ${emit(properties[key])}`);
      if (schema.additionalProperties !== false) {
        if (fields.length && schema.additionalProperties && schema.additionalProperties !== true) throw new Error("Unsupported mixed typed additional-property grammar.");
        fields.push(`[key: string]: ${schema.additionalProperties === undefined || schema.additionalProperties === true ? "unknown" : emit(schema.additionalProperties)}`);
      }
      expression = `{ ${fields.join("; ")} }`;
    } else if (schema.type === "array") {
      const prefix = schema.prefixItems === undefined ? [] : schema.prefixItems;
      if (!Array.isArray(prefix)) throw new Error("Unsupported prefixItems grammar.");
      const min = bound(schema.minItems, 0), declaredMax = bound(schema.maxItems, Infinity);
      const max = schema.items === false ? Math.min(declaredMax, prefix.length) : declaredMax;
      if (min > 128 || prefix.length > 128) throw new Error("Static tuple expansion budget exceeded.");
      const items = prefix.map(emit), rest = schema.items === false ? "never" : schema.items === undefined ? "unknown" : emit(schema.items);
      if (max < min) expression = "never";
      else if (max <= 8) {
        expression = Array.from({ length: max - min + 1 }, (_, offset) => `[${Array.from({ length: min + offset }, (_, index) => items[index] ?? rest).join(", ")}]`).join(" | ");
      } else {
        const length = Math.min(items.length, max);
        const parts = items.slice(0, length).map((type, index) => `${type}${index >= min ? "?" : ""}`);
        while (parts.length < min) parts.push(rest);
        if (max > length) parts.push(`...${rest}[]`);
        expression = `[${parts.join(", ")}]`;
      }
    } else if (schema.type === undefined && Object.keys(schema).every((key) => ["$schema", "$id", "$defs", "title", "description", "default", "examples"].includes(key))) expression = "unknown";
    else throw new Error(`Unsupported static schema type: ${String(schema.type)}`);
    active.delete(schema);
    const declaration = `type ${name} = ${expression};`;
    characters += declaration.length;
    if (characters > budget.maximumCharacters) throw new Error("Static type character budget exceeded.");
    declarations.push(declaration); shared.set(schemaKey, name);
    return name;
  }
  const rootType = emit(raw), source = `${declarations.join("\n")}\nexport type Response = ${rootType};\n`;
  if (source.length > budget.maximumCharacters) throw new Error("Static type character budget exceeded.");
  return { version: REQUEST_STATIC_TYPES_VERSION, source, rootType, nodes };
}

/** Selection by declared response format, not execution routing or failure fallback. */
export function emitResponseStaticType(version: string, raw: unknown) {
  return /^RuleAligned(?:Intrinsic|Audit)Batch@[4-8]$/.test(version) ? emitSharedJsonSchemaStaticType(raw) : emitHistoricalJsonSchemaStaticType(raw);
}
