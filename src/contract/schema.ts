import { Kind, TransformKind, Type as TypeBox, type ObjectOptions, type TObject, type TProperties } from "@sinclair/typebox";
import Ajv, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";

export type SchemaObject = Record<string, unknown>;

function closedObject<T extends TProperties>(
  properties: T,
  options: Omit<ObjectOptions, "additionalProperties"> & { additionalProperties?: never } = {},
): TObject<T> {
  return TypeBox.Object(properties, { ...options, additionalProperties: false });
}

/** TypeBox builders plus `Type.ClosedObject()` for fixed object shapes. */
export const Type: typeof TypeBox & {
  /**
   * Rejects extra properties on this object. Each nested object declares its own rules.
   *
   * @example
   * ```ts
   * const quote = Type.ClosedObject({
   *   quantity: Type.Integer({ minimum: 1 }),
   *   metadata: Type.Optional(Type.Record(Type.String(), Type.String())),
   * });
   * ```
   */
  ClosedObject: typeof closedObject;
} = Object.assign({}, TypeBox, { ClosedObject: closedObject });

export interface CompiledSchema {
  schema: SchemaObject;

  validate: ValidateFunction<unknown>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ajv = new Ajv({ strict: true, ownProperties: true });
addFormats(ajv);

export function getFields(schema: CompiledSchema | undefined): Record<string, SchemaObject> {
  return (schema?.schema.properties ?? {}) as Record<string, SchemaObject>;
}

export function propertyPointer(name: string): string {
  return `/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

export function describeValidationIssue(error: Pick<ErrorObject, "instancePath" | "params" | "message">) {
  const property: unknown = error.params.additionalProperty ?? error.params.missingProperty;
  const path = error.instancePath + (typeof property === "string" ? propertyPointer(property) : "");
  return { path, message: error.message ?? "invalid value" };
}

/** Compiles a standalone schema and saves the same JSON snapshot for OpenAPI. */
export function compileSchema(schema: unknown, location: string): CompiledSchema {
  try {
    if (!isRecord(schema) || !(Kind in schema)) {
      throw new TypeError("expected a TypeBox schema");
    }

    const json = JSON.stringify(schema, (_key, value: unknown) => {
      if (isRecord(value) && TransformKind in value) {
        throw new TypeError("TypeBox transforms are unsupported");
      }

      if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint"
        || value === undefined || (typeof value === "number" && !Number.isFinite(value))) {
        throw new TypeError("schema options must be JSON values");
      }

      return value;
    });

    const snapshot = JSON.parse(json) as SchemaObject;
    checkStandaloneSchema(snapshot);
    const validate = ajv.compile<unknown>(snapshot);
    ajv.removeSchema(snapshot);
    return { schema: snapshot, validate };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new TypeError(`${location}: ${message}`, { cause });
  }
}

function checkStandaloneSchema(schema: unknown): void {
  if (!isRecord(schema)) {
    return;
  }

  if (["$id", "$ref", "$dynamicRef", "$async"].some((key) => Object.hasOwn(schema, key))) {
    throw new TypeError("schema IDs, references, and async schemas are unsupported; inline the reusable schema");
  }

  for (const key of ["properties", "patternProperties", "dependentSchemas", "$defs"]) {
    const map = schema[key];
    if (isRecord(map)) {
      Object.values(map).forEach(checkStandaloneSchema);
    }
  }

  for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"]) {
    const list = schema[key];
    if (Array.isArray(list)) {
      list.forEach(checkStandaloneSchema);
    }
  }

  for (const key of [
    "not", "if", "then", "else", "items", "contains", "propertyNames",
    "additionalProperties", "unevaluatedProperties", "unevaluatedItems", "contentSchema",
  ]) {
    checkStandaloneSchema(schema[key]);
  }
}
