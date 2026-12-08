import type { Static, TObject, TSchema } from "@sinclair/typebox";
import type { FastifyRequest } from "fastify";
import { compileExamples, type RegisteredExample } from "./examples";
import { compileSchema, getFields, isRecord, type CompiledSchema } from "./schema";

const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

/** Uppercase HTTP methods accepted by `api.route()`. */
export type HttpMethod = (typeof methods)[number];

/**
 * Response schemas keyed by HTTP status. Use `null` for an empty response and `Type.Null()` for a JSON `null` body.
 *
 * @example
 * ```ts
 * const response = {
 *   200: Type.ClosedObject({ id: Type.String() }),
 *   204: null,
 * } satisfies ResponseSchemas;
 * ```
 */
export type ResponseSchemas = Readonly<Record<number, TSchema | null>>;

/** Request schemas, response schemas, and OpenAPI metadata. Use `Type.ClosedObject()` to reject extra fields. */
export interface StrictRouteSchema {
  /** Required string fields matching the URL's `:name` segments. Fastify decodes each segment. */
  params?: TObject;

  /**
   * Query fields are strings or arrays of strings. Percent escapes are decoded once, and `+` represents a space.
   * Omitting this schema accepts only an empty query.
   *
   * @example
   * ```ts
   * // ?tag=red&tag=blue becomes { tag: ["red", "blue"] }.
   * const querystring = Type.ClosedObject({ tag: Type.Array(Type.String()) });
   * ```
   */
  querystring?: TObject;

  /**
   * Lowercase string fields for the headers your handler uses. Repeating a declared header line produces a 400.
   *
   * The names `accept`, `content-type`, and `authorization` are reserved.
   */
  headers?: TObject;

  /**
   * Requires a UTF-8 JSON body on POST, PUT, PATCH, DELETE, or OPTIONS. Fastify's body limit applies.
   * Omit this schema for a route that accepts an empty request body only.
   */
  body?: TSchema;

  /** Declare at least one status from 200 through 599. HEAD and statuses 204, 205, and 304 use `null`. */
  response: ResponseSchemas;

  /** Optional OpenAPI operation summary. */
  summary?: string;

  /** Stable OpenAPI identifier for client generation, such as `getOrder`. Must be unique within the major. */
  operationId?: string;
}

type SchemaInput<S> = S extends TSchema ? Static<S> : undefined;

/** Validated handler input plus Fastify's `id` and `log`. Sections without a schema are `undefined`. */
export type RouteInput<S extends StrictRouteSchema> = Pick<FastifyRequest, "id" | "log"> & {
  params: SchemaInput<S["params"]>;

  /** Inferred from `schema.querystring`. */
  query: SchemaInput<S["querystring"]>;

  /** Contains only the headers named in `schema.headers`. */
  headers: SchemaInput<S["headers"]>;

  body: SchemaInput<S["body"]>;
};

type StatusCode<K> = K extends number ? K : K extends `${infer N extends number}` ? N : never;
type ResponseAtStatus<K, S> = S extends TSchema ? { status: StatusCode<K>; body: Static<S> }
  : S extends null ? { status: StatusCode<K>; body?: never } : never;

/**
 * The handler result inferred from the response map. `status` selects the type of `body`, if any.
 *
 * @example
 * ```ts
 * const reply = { status: 204 } satisfies RouteResponse<{ 204: null }>;
 * ```
 */
export type RouteResponse<R extends ResponseSchemas> = {
  [K in keyof R]: ResponseAtStatus<K, R[K]>;
}[keyof R];

/**
 * A request and its expected response. The route contract determines the types of the example values.
 *
 * @example
 * ```ts
 * const example = {
 *   body: { quantity: 2 },
 *   response: { status: 200, body: { total: 2400 } },
 * } as const;
 * ```
 */
export interface RouteExample<S extends StrictRouteSchema> {
  params?: SchemaInput<S["params"]>;

  query?: SchemaInput<S["querystring"]>;

  headers?: SchemaInput<S["headers"]>;

  body?: SchemaInput<S["body"]>;

  response: RouteResponse<S["response"]>;
}

interface RouteDefinition {
  method: HttpMethod;

  /** URL relative to the major, such as `/orders/:id`. Each parameter occupies a full segment. */
  url: string;

  schema: StrictRouteSchema;

  examples?: unknown;

  handler: unknown;
}

/**
 * Options accepted by `api.get()`, `api.post()`, and the other method helpers.
 * Use `satisfies StrictRouteSchema` when you declare a schema separately from its route.
 *
 * @example
 * ```ts
 * const schema = { response: { 200: Type.Literal("ok") } } satisfies StrictRouteSchema;
 * api.get({ url: "/health", schema, handler: () => ({ status: 200, body: "ok" }) });
 * ```
 */
export interface StrictRouteOptions<S extends StrictRouteSchema> extends Omit<RouteDefinition, "method"> {
  schema: S;

  /** Named examples checked at startup and included in OpenAPI. Use synthetic values. */
  examples?: NoInfer<Readonly<Record<string, RouteExample<S>>>>;

  /** Returns a declared result or a promise of one. Thrown errors and invalid replies produce a generic 500. */
  handler: (request: RouteInput<NoInfer<S>>) => RouteResponse<NoInfer<S>["response"]> | Promise<RouteResponse<NoInfer<S>["response"]>>;
}

/** Options for `api.route()`, which takes an explicit HTTP method. */
export interface StrictRoute<S extends StrictRouteSchema> extends StrictRouteOptions<S> {
  method: HttpMethod;
}

type MethodRegistrar = <const S extends StrictRouteSchema>(route: StrictRouteOptions<S>) => void;

/** Registers routes inside a version's `routes` callback. Invalid contracts and conflicts fail at startup. */
export interface RouteRegistrar {
  /** Registers a GET route. */
  get: MethodRegistrar;

  /** Registers a POST route. */
  post: MethodRegistrar;

  /** Registers a PUT route. */
  put: MethodRegistrar;

  /** Registers a PATCH route. */
  patch: MethodRegistrar;

  /** Registers a DELETE route. */
  delete: MethodRegistrar;

  /** Registers a HEAD route. Its declared responses use `null` for an empty body. */
  head: MethodRegistrar;

  /** Registers an OPTIONS route. */
  options: MethodRegistrar;

  /** Registers a route whose options supply the HTTP method explicitly. */
  route<const S extends StrictRouteSchema>(route: StrictRoute<S>): void;
}

type RequestPart = "params" | "querystring" | "headers" | "body";
type Input = Pick<FastifyRequest, "id" | "log"> & Record<"params" | "query" | "headers" | "body", unknown>;
type Segment = string | { parameter: string };

export interface RegisteredRoute {
  method: HttpMethod;

  url: string;

  segments: readonly Segment[];

  summary?: string;

  operationId?: string;

  request: Partial<Record<RequestPart, CompiledSchema>>;

  responses: ReadonlyMap<number, CompiledSchema | null>;

  examples: readonly RegisteredExample[];

  handler: (request: Input) => unknown;
}

export const openApiPath = "/openapi.json";
const routeFields = new Set(["method", "url", "schema", "handler", "examples"]);
const schemaFields = new Set(["params", "querystring", "headers", "body", "response", "summary", "operationId"]);
const requestParts = ["params", "querystring", "headers", "body"] as const;
const reservedHeaders = new Set(["accept", "content-type", "authorization"]);

function checkFields(value: object, allowed: ReadonlySet<string>, label: string): void {
  const field = Object.keys(value).find((key) => !allowed.has(key));
  if (field !== undefined) {
    throw new TypeError(`${label}: unknown field '${field}'`);
  }
}

function urlSegments(url: string, label: string): Segment[] {
  if (url === "/") {
    return [];
  }

  if (typeof url !== "string" || !url.startsWith("/")) {
    throw new TypeError(`${label}: url must start with '/'`);
  }

  const names = new Set<string>();
  return url.slice(1).split("/").map((segment) => {
    const name = /^:([A-Za-z][A-Za-z0-9_]*)$/.exec(segment)?.[1];
    if (name) {
      if (names.has(name)) {
        throw new TypeError(`${label}: repeated path parameter '${name}'`);
      }

      names.add(name);
      return { parameter: name };
    }

    if (!/^[A-Za-z0-9._~-]+$/.test(segment) || segment === "." || segment === "..") {
      throw new TypeError(`${label}: use literal segments or whole-segment ':name' parameters`);
    }

    return segment;
  });
}

function isStringSchema(schema: unknown): boolean {
  if (!isRecord(schema)) {
    return false;
  }

  if (schema.type !== undefined) {
    return schema.type === "string";
  }

  return [schema.anyOf, schema.oneOf].some((variants) => {
    return Array.isArray(variants) && variants.length > 0 && variants.every(isStringSchema);
  });
}

function checkParameters(route: RegisteredRoute, label: string): void {
  const names = route.segments.flatMap((segment) => typeof segment === "string" ? [] : [segment.parameter]);
  for (const part of ["params", "querystring", "headers"] as const) {
    const compiled = route.request[part];
    if (compiled && (compiled.schema.type !== "object" || !isRecord(compiled.schema.properties))) {
      throw new TypeError(`${label} ${part}: expected a TypeBox object with named fields`);
    }

    const fields = getFields(compiled);
    const required = (compiled?.schema.required ?? []) as string[];
    if (part === "params" && (Object.keys(fields).length !== names.length
      || names.some((name) => !Object.hasOwn(fields, name) || !required.includes(name)))) {
      throw new TypeError(`${label} params: declare exactly the path parameters as required strings (${names.join(", ") || "none"})`);
    }

    for (const [name, field] of Object.entries(fields)) {
      if (part === "headers" && (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) || reservedHeaders.has(name))) {
        throw new TypeError(`${label} headers: '${name}' must be a lowercase, non-reserved HTTP header name`);
      }

      const stringArray = part === "querystring" && field.type === "array" && isStringSchema(field.items);
      if (!isStringSchema(field) && !stringArray) {
        const expected = part === "querystring" ? "a string or an array of strings" : "a string";
        throw new TypeError(`${label} ${part}.${name}: expected ${expected}; URL values and headers are not coerced`);
      }
    }
  }
}

export function compileRoute(definition: RouteDefinition): RegisteredRoute {
  if (!isRecord(definition)) {
    throw new TypeError("Expected a strict Fastify route object");
  }

  const { method, url, schema, handler } = definition;
  const label = `${method} ${url}`;
  checkFields(definition, routeFields, label);
  if (!methods.includes(method)) {
    throw new TypeError(`${label}: unsupported HTTP method`);
  }

  if (url === openApiPath) {
    throw new TypeError(`${label}: reserved for the OpenAPI document`);
  }

  if (typeof handler !== "function") {
    throw new TypeError(`${label}: handler must be a function`);
  }

  if (!isRecord(schema)) {
    throw new TypeError(`${label}: define a route schema with a response map`);
  }

  checkFields(schema, schemaFields, `${label} schema`);
  if (schema.summary !== undefined && typeof schema.summary !== "string") {
    throw new TypeError(`${label}: summary must be a string`);
  }

  const { operationId } = schema;
  if (operationId !== undefined && (typeof operationId !== "string" || operationId.trim() === "")) {
    throw new TypeError(`${label}: operationId must be a nonempty string`);
  }

  if (schema.body !== undefined && (method === "GET" || method === "HEAD")) {
    throw new TypeError(`${label}: Fastify does not accept a body schema for ${method}`);
  }

  const segments = urlSegments(url, label);
  if (!isRecord(schema.response) || Object.keys(schema.response).length === 0) {
    throw new TypeError(`${label}: declare at least one response`);
  }

  const responses = new Map<number, CompiledSchema | null>();
  for (const [key, responseSchema] of Object.entries(schema.response)) {
    if (!/^[2-5]\d\d$/.test(key)) {
      throw new TypeError(`${label}: response status '${key}' must be an integer from 200 to 599`);
    }

    const status = Number(key);
    if ((method === "HEAD" || status === 204 || status === 205 || status === 304) && responseSchema !== null) {
      throw new TypeError(`${label}: response ${status} must use null for an empty body`);
    }

    responses.set(status, responseSchema === null ? null : compileSchema(responseSchema, `${label} response ${status}`));
  }

  const route: RegisteredRoute = {
    method,
    url,
    segments,
    responses,
    ...(schema.summary === undefined ? {} : { summary: schema.summary }),
    ...(operationId === undefined ? {} : { operationId }),
    request: {},
    examples: [],
    handler: handler as RegisteredRoute["handler"],
  };

  for (const part of requestParts) {
    const requestSchema = schema[part];
    if (requestSchema !== undefined) {
      route.request[part] = compileSchema(requestSchema, `${label} ${part}`);
    }
  }

  checkParameters(route, label);
  route.examples = compileExamples(definition.examples, route);
  return route;
}

function overlaps(a: RegisteredRoute, b: RegisteredRoute): boolean {
  return a.segments.length === b.segments.length && a.segments.every((segment, index) => {
    const other = b.segments[index];
    return typeof segment !== "string" || typeof other !== "string" || segment === other;
  });
}

function constrains(a: RegisteredRoute, b: RegisteredRoute): boolean {
  return b.segments.every((segment, index) => typeof segment !== "string" || segment === a.segments[index]);
}

export function checkConflicts(route: RegisteredRoute, registered: readonly RegisteredRoute[]): void {
  const label = `${route.method} ${route.url}`;
  for (const existing of registered) {
    if (route.operationId !== undefined && route.operationId === existing.operationId) {
      throw new Error(`${label}: operationId '${route.operationId}' is already used by ${existing.method} ${existing.url}`);
    }

    if (!overlaps(route, existing)) {
      continue;
    }

    const narrower = constrains(route, existing);
    const wider = constrains(existing, route);
    const sameMethod = route.method === existing.method;
    if (narrower && wider && (sameMethod || route.url !== existing.url)) {
      throw new Error(`${label}: conflicts with ${existing.method} ${existing.url}`);
    }

    if (!narrower && !wider && sameMethod) {
      throw new Error(`${label}: ambiguous overlap with ${existing.method} ${existing.url}`);
    }
  }
}
