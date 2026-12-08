import { MIMEType } from "node:util";
import type { RouteOptions } from "fastify";
import { describeValidationIssue, propertyPointer, type CompiledSchema, type SchemaObject } from "./schema";

type Location = "params" | "query" | "headers" | "body";

interface Issue {
  location: Location;

  path: string;

  message: string;
}

export class InvalidRequest extends Error {
  readonly issues: Issue[];

  constructor(...issues: Issue[]) {
    super("Request failed validation");
    this.issues = issues;
  }
}

export function supportsJson(contentType: string | undefined, contentEncoding: string | undefined): boolean {
  if (contentType === undefined || (contentEncoding !== undefined && contentEncoding.toLowerCase() !== "identity")) {
    return false;
  }

  try {
    const mime = new MIMEType(contentType);
    const charset = mime.params.get("charset");
    return mime.essence === "application/json" && (charset === null || charset.toLowerCase() === "utf-8");
  } catch {
    return false;
  }
}

function decodeQueryComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll("+", " "));
  } catch (error) {
    if (!(error instanceof URIError)) {
      throw error;
    }

    throw new InvalidRequest({ location: "query", path: "", message: "invalid percent encoding" });
  }
}

export function decodeQuery(url: string, fields: Record<string, SchemaObject>): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = Object.create(null);
  const start = url.indexOf("?");
  if (start === -1) {
    return query;
  }

  for (const pair of url.slice(start + 1).split("&")) {
    if (pair === "") {
      continue;
    }

    const equals = pair.indexOf("=");
    const name = decodeQueryComponent(equals === -1 ? pair : pair.slice(0, equals));
    const value = equals === -1 ? "" : decodeQueryComponent(pair.slice(equals + 1));
    const previous = query[name];
    if (Array.isArray(previous)) {
      previous.push(value);
      continue;
    }

    if (previous !== undefined) {
      query[name] = [previous, value];
      continue;
    }

    query[name] = fields[name]?.type === "array" ? [value] : value;
  }

  return query;
}

export function projectHeaders(headers: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  const projected: Record<string, unknown> = Object.create(null);
  for (const name of names) {
    if (Object.hasOwn(headers, name)) {
      projected[name] = headers[name];
    }
  }

  return projected;
}

export function rejectDuplicateHeaders(rawHeaders: readonly string[], names: ReadonlySet<string>): void {
  const seen = new Set<string>();
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const name = rawHeaders[index]?.toLowerCase();
    if (name === undefined || !names.has(name)) {
      continue;
    }

    if (seen.has(name)) {
      throw new InvalidRequest({ location: "headers", path: propertyPointer(name), message: "must occur only once" });
    }

    seen.add(name);
  }
}

export const formatValidationError: NonNullable<RouteOptions["schemaErrorFormatter"]> = (errors, part) => {
  const location = part === "querystring" ? "query" : part;
  return new InvalidRequest(...errors.map<Issue>((error) => ({ location, ...describeValidationIssue(error) })));
};

export function checkBodyPresence(required: boolean, body: unknown): void {
  if (required && body === undefined) {
    throw new InvalidRequest({ location: "body", path: "", message: "JSON body is required" });
  }

  if (!required && body !== undefined) {
    throw new InvalidRequest({ location: "body", path: "", message: "unexpected request body" });
  }
}

export function checkInput(
  compiled: CompiledSchema | undefined,
  value: unknown,
  part: Parameters<typeof formatValidationError>[1],
): void {
  if (compiled && !compiled.validate(value)) {
    throw formatValidationError(compiled.validate.errors ?? [], part);
  }
}
