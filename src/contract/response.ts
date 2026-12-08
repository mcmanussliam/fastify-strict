import { describeValidationIssue, isRecord, type CompiledSchema } from "./schema";

export interface EncodedResponse {
  status: number;

  json?: string;
}

function validateBody(schema: CompiledSchema, body: unknown, status: number, label: string): void {
  if (schema.validate(body)) {
    return;
  }

  const firstError = schema.validate.errors?.[0];
  const failure = `${label} failed validation for HTTP ${status}`;
  if (!firstError) {
    throw new Error(failure);
  }

  const { path, message } = describeValidationIssue(firstError);
  throw new Error(`${failure} at '${path || "/"}': ${message}`);
}

/** Validates the handler result before and after JSON serialization. */
export function encodeResponse(
  responses: ReadonlyMap<number, CompiledSchema | null>,
  result: unknown,
): EncodedResponse {
  if (!isRecord(result) || typeof result.status !== "number") {
    throw new Error("Expected a response object with a numeric status");
  }

  const { status, body } = result;
  const response = responses.get(status);
  if (response === undefined) {
    throw new Error(`Handler returned undeclared status ${status}; expected ${[...responses.keys()].join(", ")}`);
  }

  if (response === null) {
    if (body !== undefined) {
      throw new Error(`Handler returned a body for an empty response (HTTP ${status})`);
    }

    return { status };
  }

  if (body === undefined) {
    throw new Error(`Handler response is missing a body for HTTP ${status}`);
  }

  validateBody(response, body, status, "Handler response");

  const json = JSON.stringify(body);
  if (json === undefined) {
    throw new Error(`Handler response could not be serialized for HTTP ${status}`);
  }

  validateBody(response, JSON.parse(json), status, "Serialized handler response");
  return { status, json };
}
