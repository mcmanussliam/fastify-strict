import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  checkBodyPresence, checkInput, decodeQuery, formatValidationError, InvalidRequest, projectHeaders, rejectDuplicateHeaders, supportsJson,
} from "../contract/input";
import { encodeResponse } from "../contract/response";
import type { RegisteredRoute } from "../contract/route";
import { compileSchema, getFields, isRecord, Type } from "../contract/schema";
import { buildResponses } from "../openapi/document";
import { sendError, sendJson } from "./errors";

const emptyQuery = compileSchema(Type.ClosedObject({}), "default querystring");

function payloadPresent(request: FastifyRequest): boolean {
  return request.headers["transfer-encoding"] !== undefined || Number(request.headers["content-length"]) > 0;
}

export function registerRoute(scope: FastifyInstance, route: RegisteredRoute): void {
  const { params, headers, body } = route.request;
  const querystring = route.request.querystring ?? emptyQuery;
  const headerNames = Object.keys(getFields(headers));
  const declaredHeaders = new Set(headerNames);
  const queryFields = getFields(querystring);
  const validators = { params, headers, body, querystring };
  const response = Object.fromEntries(Object.entries(buildResponses(route)).map(([status, wireResponse]) => {
    return [status, wireResponse.content ? wireResponse : { description: wireResponse.description, type: "null" }];
  }));

  const schema = structuredClone({
    ...(params ? { params: params.schema } : {}),
    ...(headers ? { headers: headers.schema } : {}),
    ...(body ? { body: body.schema } : {}),
    ...(route.summary === undefined ? {} : { summary: route.summary }),
    ...(route.operationId === undefined ? {} : { operationId: route.operationId }),
    querystring: querystring.schema,
    response,
  });

  scope.route({
    method: route.method,
    url: route.url,
    exposeHeadRoute: false,
    attachValidation: false,
    schema,
    schemaErrorFormatter: formatValidationError,
    validatorCompiler({ httpPart }) {
      if (httpPart === "headers" && headers) {
        return (value: unknown) => {
          const projected = projectHeaders(isRecord(value) ? value : {}, headerNames);
          return headers.validate(projected) || { error: headers.validate.errors ?? [] };
        };
      }

      if (httpPart === "body" || httpPart === "params" || httpPart === "querystring") {
        const compiled = validators[httpPart];
        if (compiled) {
          return compiled.validate;
        }
      }

      throw new Error(`Unexpected validation part '${httpPart}' for ${route.method} ${route.url}`);
    },
    serializerCompiler() {
      return JSON.stringify;
    },
    async onRequest(request, reply) {
      const hasPayload = payloadPresent(request);
      if (!body) {
        if (hasPayload) {
          throw new InvalidRequest({ location: "body", path: "", message: "unexpected request body" });
        }

        return;
      }

      const contentType = request.headers["content-type"];
      if (!hasPayload && contentType === undefined) {
        return;
      }

      if (!supportsJson(contentType, request.headers["content-encoding"])) {
        return sendError(reply, 415);
      }
    },
    async preValidation(request) {
      request.query = decodeQuery(request.url, queryFields);
      if (declaredHeaders.size > 0) {
        rejectDuplicateHeaders(request.raw.rawHeaders, declaredHeaders);
      }

      checkBodyPresence(body !== undefined, request.body);
    },
    async handler(request, reply) {
      const projectedHeaders = headers ? projectHeaders(request.headers, headerNames) : undefined;

      // Host preHandler hooks run after Fastify's schema validators and may change request data.
      checkBodyPresence(body !== undefined, request.body);
      checkInput(params, request.params, "params");
      checkInput(body, request.body, "body");
      checkInput(querystring, request.query, "querystring");
      checkInput(headers, projectedHeaders, "headers");

      try {
        const result = await route.handler({
          id: request.id,
          log: request.log,
          params: params ? request.params : undefined,
          query: route.request.querystring ? request.query : undefined,
          headers: projectedHeaders,
          body: body ? request.body : undefined,
        });
        const encoded = encodeResponse(route.responses, result);
        if (encoded.json === undefined) {
          return reply.code(encoded.status).send();
        }

        return sendJson(reply, encoded.status, encoded.json);
      } catch (error) {
        request.log.error({ err: error, route: `${route.method} ${route.url}` }, "Strict API handler failed");
        return sendError(reply, 500);
      }
    },
  });
}
