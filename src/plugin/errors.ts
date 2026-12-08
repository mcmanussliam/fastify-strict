import type { FastifyReply, FastifyRequest } from "fastify";
import { InvalidRequest } from "../contract/input";
import { isRecord } from "../contract/schema";
import { frameworkErrors, type FrameworkErrorStatus } from "../openapi/document";

export function sendJson(reply: FastifyReply, status: number, json: string): FastifyReply {
  return reply.code(status).type("application/json; charset=utf-8").send(Buffer.from(json));
}

export function sendError(reply: FastifyReply, status: Exclude<FrameworkErrorStatus, 400>): FastifyReply {
  if (reply.request.method === "HEAD") {
    return reply.code(status).send();
  }

  return sendJson(reply, status, JSON.stringify({ error: frameworkErrors[status].code }));
}

function sendInvalidRequest(reply: FastifyReply, error: InvalidRequest): FastifyReply {
  if (reply.request.method === "HEAD") {
    return reply.code(400).send();
  }

  return sendJson(reply, 400, JSON.stringify({ error: frameworkErrors[400].code, issues: error.issues }));
}

export function handleError(error: unknown, _request: FastifyRequest, reply: FastifyReply): FastifyReply | void {
  if (error instanceof InvalidRequest) {
    return sendInvalidRequest(reply, error);
  }

  const code = isRecord(error) ? error.code : undefined;
  switch (code) {
    case "FST_ERR_CTP_BODY_TOO_LARGE":
      return sendError(reply, 413);
    case "FST_ERR_CTP_INVALID_MEDIA_TYPE":
      return sendError(reply, 415);
    case "FST_ERR_CTP_EMPTY_JSON_BODY":
    case "FST_ERR_CTP_INVALID_JSON_BODY":
    case "FST_ERR_CTP_INVALID_CONTENT_LENGTH":
      return sendInvalidRequest(reply, new InvalidRequest({ location: "body", path: "", message: "expected a valid JSON body" }));
    default:
      // Host hooks and plugins keep control of their own errors.
      throw error;
  }
}
