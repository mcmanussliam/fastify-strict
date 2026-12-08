import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "fastify-strict";
import { compileRoute } from "../../src/contract/route";
import { buildOpenApi } from "../../src/openapi/document";

function unusedHandler(): never {
  throw new Error("Unit tests do not invoke handlers");
}

test("schemas and OpenAPI documents stay independent of the registered snapshot", () => {
  const name = Type.String({ minLength: 1 });
  const response = Type.ClosedObject({ name });
  const route = compileRoute({
    method: "GET",
    url: "/health",
    schema: { response: { 200: response } },
    handler: unusedHandler,
  });

  response.properties.name.minLength = 100;
  const first = buildOpenApi("Health", 3, "/api/v3", [route]);
  const schema = first.paths["/health"]?.get?.responses[200]?.content?.["application/json"].schema;
  assert.deepEqual(schema, {
    type: "object",
    additionalProperties: false,
    required: ["name"],
    properties: { name: { type: "string", minLength: 1 } },
  });
  delete first.paths["/health"];
  assert.ok(buildOpenApi("Health", 3, "/api/v3", [route]).paths["/health"]?.get);
});

test("OpenAPI describes JSON and framework errors when they share a status", () => {
  const route = compileRoute({
    method: "POST",
    url: "/widgets/:id",
    schema: {
      operationId: "createWidget",
      params: Type.Object({ id: Type.String() }),
      querystring: Type.Object({ tag: Type.Optional(Type.Array(Type.String())) }, { additionalProperties: false }),
      headers: Type.Object({ "x-mode": Type.Literal("strict") }, { additionalProperties: false }),
      body: Type.Object({ name: Type.String() }, { additionalProperties: false }),
      response: { 201: Type.String(), 204: null, 400: Type.Literal("rejected") },
    },
    handler: unusedHandler,
  });

  const document = buildOpenApi("Widgets", 2, "/internal/api/v2", [route]);
  assert.equal(document.openapi, "3.1.0");
  assert.deepEqual(document.info, { title: "Widgets", version: "2" });
  assert.deepEqual(document.servers, [{ url: "/internal/api/v2" }]);
  const operation = document.paths["/widgets/{id}"]?.post;
  assert.ok(operation);
  assert.equal(operation.operationId, "createWidget");
  assert.deepEqual(operation.parameters, [
    { name: "id", in: "path", required: true, schema: { type: "string" } },
    { name: "tag", in: "query", required: false, schema: { type: "array", items: { type: "string" } }, style: "form", explode: true },
    { name: "x-mode", in: "header", required: true, schema: { type: "string", const: "strict" } },
  ]);
  assert.equal(operation.requestBody?.required, true);
  assert.equal(operation.requestBody.content["application/json"].schema.additionalProperties, false);
  assert.deepEqual(Object.keys(operation.responses), ["201", "204", "400", "413", "415", "500"]);
  assert.equal(operation.responses[204]?.content, undefined);
  const alternatives = operation.responses[400]?.content?.["application/json"].schema.anyOf;
  assert.ok(Array.isArray(alternatives));
  assert.deepEqual(alternatives[0], { type: "string", const: "rejected" });
  assert.match(JSON.stringify(alternatives[1]), /"const":"invalid_request"/);
});

test("OpenAPI publishes the same named example on request parameters, body, and the declared response", () => {
  const route = compileRoute({
    method: "POST",
    url: "/widgets/:id",
    schema: {
      params: Type.Object({ id: Type.String() }),
      body: Type.Object({ quantity: Type.Integer() }),
      response: { 200: Type.String(), 400: Type.String() },
    },
    examples: {
      soldOut: { params: { id: "lamp" }, body: { quantity: 4 }, response: { status: 400, body: "sold out" } },
    },
    handler: unusedHandler,
  });

  const operation = buildOpenApi("Widgets", 2, "/api/v2", [route]).paths["/widgets/{id}"]?.post;
  assert.deepEqual(operation?.parameters?.[0]?.examples, { soldOut: { value: "lamp" } });
  assert.deepEqual(operation?.requestBody?.content["application/json"].examples, { soldOut: { value: { quantity: 4 } } });
  assert.deepEqual(operation?.responses[400]?.content?.["application/json"].examples, { soldOut: { value: "sold out" } });
  assert.equal(operation?.responses[200]?.content?.["application/json"].examples, undefined);
});
