import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "fastify-strict";
import { encodeResponse } from "../../src/contract/response";
import { compileSchema } from "../../src/contract/schema";

const responses = new Map([
  [200, compileSchema(Type.Object({ count: Type.Integer() }, { additionalProperties: false }), "response 200")],
  [201, compileSchema(Type.Null(), "response 201")],
  [204, null],
]);

test("encodes declared JSON and distinguishes empty responses from JSON null", () => {
  assert.deepEqual(encodeResponse(responses, { status: 200, body: { count: 2 } }), { status: 200, json: '{"count":2}' });
  assert.deepEqual(encodeResponse(responses, { status: 201, body: null }), { status: 201, json: "null" });
  assert.deepEqual(encodeResponse(responses, { status: 204 }), { status: 204 });
});

test("rejects undeclared statuses, missing bodies, and invalid response values", () => {
  assert.throws(() => encodeResponse(responses, { status: 202 }), /undeclared status 202; expected 200, 201, 204/);
  assert.throws(() => encodeResponse(responses, { status: 200 }), /missing a body for HTTP 200/);
  assert.throws(() => encodeResponse(responses, { status: 200, body: { count: "2" } }), /HTTP 200 at '\/count': must be integer/);
  assert.throws(() => encodeResponse(responses, { status: 200, body: { count: 2, extra: true } }), /failed validation/);
  assert.throws(() => encodeResponse(responses, { status: 204, body: null }), /body for an empty response/);
});

test("validates the serialized JSON when serialization changes the handler's value", () => {
  const body = { count: 2 };
  Object.defineProperty(body, "toJSON", {
    value: () => ({ count: "2" }),
  });

  assert.throws(() => encodeResponse(responses, { status: 200, body }), /Serialized handler response failed validation/);
});
