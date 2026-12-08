import type { HttpMethod, RegisteredRoute } from "../contract/route";
import { getFields, type SchemaObject } from "../contract/schema";

type OpenApiExamples = Record<string, { value: unknown }>;

interface JsonContent {
  "application/json": {
    schema: SchemaObject;
    examples?: OpenApiExamples;
  };
}

interface OpenApiParameter {
  name: string;

  in: "path" | "query" | "header";

  required: boolean;

  schema: SchemaObject;

  style?: "form";

  explode?: boolean;

  examples?: OpenApiExamples;
}

interface OpenApiResponse {
  description: string;

  /** Media types and schemas for responses that carry a body. */
  content?: JsonContent;
}

interface OpenApiOperation {
  summary?: string;

  operationId?: string;

  parameters?: OpenApiParameter[];

  requestBody?: { required: true; content: JsonContent };

  responses: Record<string, OpenApiResponse>;
}

/** The OpenAPI 3.1 document for one API major. */
export interface OpenApiDocument {
  openapi: "3.1.0";

  /** The configured title and major version as a string, such as `"1"`. */
  info: { title: string; version: string };

  /** The full API prefix, including any parent Fastify prefix. */
  servers: { url: string }[];

  /** Paths relative to `servers[0].url`, with OpenAPI parameters such as `/orders/{id}`. */
  paths: Record<string, Partial<Record<Lowercase<HttpMethod>, OpenApiOperation>>>;
}

export const frameworkErrors = {
  400: { code: "invalid_request", description: "Request decoding or validation failed" },
  413: { code: "payload_too_large", description: "JSON payload exceeds the size limit" },
  415: { code: "unsupported_media_type", description: "Unsupported request media type, charset, or content encoding" },
  500: { code: "internal_server_error", description: "Handler failed or returned an invalid response" },
} as const;

export type FrameworkErrorStatus = keyof typeof frameworkErrors;

function errorSchema(status: FrameworkErrorStatus): SchemaObject {
  const error = { type: "string", const: frameworkErrors[status].code };
  if (status !== 400) {
    return { type: "object", additionalProperties: false, required: ["error"], properties: { error } };
  }

  const issue = {
    type: "object",
    additionalProperties: false,
    required: ["location", "path", "message"],
    properties: {
      location: { type: "string", enum: ["params", "query", "headers", "body"] },
      path: { type: "string", description: "JSON Pointer within the request section" },
      message: { type: "string" },
    },
  };

  return {
    type: "object",
    additionalProperties: false,
    required: ["error", "issues"],
    properties: { error, issues: { type: "array", minItems: 1, items: issue } },
  };
}

function namedExamples(route: RegisteredRoute, getValue: (example: RegisteredRoute["examples"][number]) => unknown): OpenApiExamples | undefined {
  const entries = route.examples.flatMap((example) => {
    const value = getValue(example);
    return value === undefined ? [] : [[example.name, { value }]];
  });

  return entries.length ? Object.fromEntries(entries) : undefined;
}

function jsonContent(schema: SchemaObject, examples?: OpenApiExamples): JsonContent {
  return { "application/json": { schema, ...(examples ? { examples } : {}) } };
}

export function buildResponses(route: RegisteredRoute): Record<string, OpenApiResponse> {
  const responses: Record<string, OpenApiResponse> = {};
  for (const [status, response] of route.responses) {
    const description = response?.schema.description;
    const examples = namedExamples(route, ({ response: example }) => {
      return example.status === status && example.json !== undefined ? JSON.parse(example.json) : undefined;
    });

    responses[status] = {
      description: typeof description === "string" ? description : `HTTP ${status}${response ? "" : " with no response body"}`,
      ...(response ? { content: jsonContent(response.schema, examples) } : {}),
    };
  }

  const errors: FrameworkErrorStatus[] = route.request.body ? [400, 413, 415, 500] : [400, 500];
  for (const status of errors) {
    const declared = responses[status];
    const error = errorSchema(status);
    const handlerSchema = declared?.content?.["application/json"].schema;
    const examples = declared?.content?.["application/json"].examples;
    const description = frameworkErrors[status].description;
    responses[status] = {
      description: declared ? `${declared.description}. Framework error: ${description}.` : description,
      ...(route.method === "HEAD" ? {} : { content: jsonContent(handlerSchema ? { anyOf: [handlerSchema, error] } : error, examples) }),
    };
  }

  return responses;
}

function buildOperation(route: RegisteredRoute): OpenApiOperation {
  const parameters: OpenApiParameter[] = [];

  for (const [section, location, key] of [["params", "path", "params"], ["querystring", "query", "query"], ["headers", "header", "headers"]] as const) {
    const schema = route.request[section];
    const required = (schema?.schema.required ?? []) as string[];

    for (const [name, field] of Object.entries(getFields(schema))) {
      const examples = namedExamples(route, (example) => example[key][name]);
      parameters.push({
        name, in: location, required: location === "path" || required.includes(name), schema: field,
        ...(location === "query" ? { style: "form", explode: true } as const : {}),
        ...(examples ? { examples } : {}),
      });
    }
  }

  const bodyExamples = namedExamples(route, ({ payload }) => payload === undefined ? undefined : JSON.parse(payload));
  return {
    ...(route.summary === undefined ? {} : { summary: route.summary }),
    ...(route.operationId === undefined ? {} : { operationId: route.operationId }),
    ...(parameters.length ? { parameters } : {}),
    ...(route.request.body ? { requestBody: { required: true, content: jsonContent(route.request.body.schema, bodyExamples) } } : {}),
    responses: buildResponses(route),
  };
}

export function buildOpenApi(title: string, major: number, basePath: string, routes: readonly RegisteredRoute[]): OpenApiDocument {
  const document: OpenApiDocument = {
    openapi: "3.1.0",
    info: { title, version: String(major) },
    servers: [{ url: basePath }],
    paths: {},
  };

  const sorted = [...routes].sort((left, right) => {
    const first = `${left.url} ${left.method}`;
    const second = `${right.url} ${right.method}`;
    return first < second ? -1 : first > second ? 1 : 0;
  });

  for (const route of sorted) {
    const url = `/${route.segments.map((segment) => typeof segment === "string" ? segment : `{${segment.parameter}}`).join("/")}`;
    const path = document.paths[url] ??= {};
    path[route.method.toLowerCase() as Lowercase<HttpMethod>] = buildOperation(route);
  }

  return structuredClone(document);
}
