import { validateHeaderValue } from "node:http";
import { isDeepStrictEqual } from "node:util";
import type { FastifyInstance } from "fastify";
import type { RegisteredRoute } from "./route";
import { checkBodyPresence, checkInput, InvalidRequest, supportsJson } from "./input";
import { encodeResponse, type EncodedResponse } from "./response";
import { getFields, isRecord } from "./schema";

export interface RegisteredExample {
  name: string;

  method: RegisteredRoute["method"];

  url: string;

  params: Record<string, unknown>;

  query: Record<string, unknown>;

  headers: Record<string, string>;

  payload?: string;

  response: EncodedResponse;
}

const exampleFields = new Set(["params", "query", "headers", "body", "response"]);

function readParameters(example: Record<string, unknown>, route: RegisteredRoute) {
  const result: Record<"params" | "query" | "headers", Record<string, unknown>> = { params: {}, query: {}, headers: {} };
  for (const [field, part] of [["params", "params"], ["query", "querystring"], ["headers", "headers"]] as const) {
    const schema = route.request[part];
    const value = example[field] === undefined ? {} : example[field];
    if (!isRecord(value)) {
      throw new TypeError(`${field} must be an object`);
    }

    const declared = getFields(schema);
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(declared, key)) {
        throw new TypeError(`${field}.${key} has no declared parameter`);
      }
    }

    checkInput(schema, value, part);
    result[field] = structuredClone(value);
  }

  return result;
}

function requestUrl(route: RegisteredRoute, params: Record<string, unknown>, query: Record<string, unknown>): string {
  const path = route.segments.map((segment) => {
    if (typeof segment === "string") {
      return segment;
    }

    return encodeURIComponent(String(params[segment.parameter]));
  });

  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (values.length === 0) {
      throw new TypeError(`query.${name} needs at least one value to encode a query key`);
    }

    for (const item of values) {
      if (typeof item !== "string") {
        throw new TypeError(`query.${name} must contain strings`);
      }

      search.append(name, item);
    }
  }

  return `/${path.join("/")}${search.size ? `?${search}` : ""}`;
}

/** Checks example values at registration and prepares requests for later replay. */
export function compileExamples(examples: unknown, route: RegisteredRoute): RegisteredExample[] {
  if (examples === undefined) {
    return [];
  }

  if (!isRecord(examples)) {
    throw new TypeError(`${route.method} ${route.url}: examples must be an object keyed by name`);
  }

  return Object.entries(examples).map(([name, example]) => {
    try {
      if (!name.trim() || !isRecord(example) || Object.keys(example).some((key) => !exampleFields.has(key))) {
        throw new TypeError("expected a name and an example with params, query, headers, body or response fields");
      }

      const { params, query, headers: rawHeaders } = readParameters(example, route);
      const headers: Record<string, string> = Object.create(null);
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (typeof value !== "string") {
          throw new TypeError(`headers.${key} must be a string`);
        }

        validateHeaderValue(key, value);
        headers[key] = value;
      }

      const body = route.request.body;
      checkBodyPresence(body !== undefined, example.body);
      checkInput(body, example.body, "body");
      const payload = JSON.stringify(example.body);
      if (body) {
        if (payload === undefined) {
          throw new TypeError("body must serialize to JSON");
        }

        checkInput(body, JSON.parse(payload), "body");
      }

      return {
        name,
        method: route.method,
        url: requestUrl(route, params, query),
        params,
        query,
        headers,
        ...(payload === undefined ? {} : { payload }),
        response: encodeResponse(route.responses, example.response),
      };
    } catch (cause) {
      const issue = cause instanceof InvalidRequest ? cause.issues[0] : undefined;
      const message = issue ? `${issue.location}${issue.path} ${issue.message}` : cause instanceof Error ? cause.message : String(cause);
      throw new TypeError(`${route.method} ${route.url} example '${name}': ${message}`, { cause });
    }
  });
}

export async function verifyExample(app: Pick<FastifyInstance, "inject">, prefix: string, example: RegisteredExample): Promise<void> {
  const url = prefix + example.url;
  const { payload, response } = example;
  const result = await app.inject({
    method: example.method,
    url,
    headers: { ...example.headers, ...(payload === undefined ? {} : { "content-type": "application/json" }) },
    ...(payload === undefined ? {} : { payload }),
  });

  const label = `${example.method} ${url} example '${example.name}'`;
  if (result.statusCode !== response.status) {
    throw new Error(`${label}: expected HTTP ${response.status}, received ${result.statusCode}`);
  }

  if (response.json === undefined) {
    if (result.body !== "") {
      throw new Error(`${label}: expected an empty response body`);
    }

    return;
  }

  const contentType = result.headers["content-type"];
  if (typeof contentType !== "string" || !supportsJson(contentType, undefined)) {
    throw new Error(`${label}: expected an application/json response`);
  }

  try {
    if (isDeepStrictEqual(result.json(), JSON.parse(response.json))) {
      return;
    }
  } catch (cause) {
    throw new Error(`${label}: expected a JSON response`, { cause });
  }

  throw new Error(`${label}: response body differs from the example`);
}
