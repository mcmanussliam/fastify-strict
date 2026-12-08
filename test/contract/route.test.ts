import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "fastify-strict";
import { checkConflicts, compileRoute } from "../../src/contract/route";

type RouteDefinition = Parameters<typeof compileRoute>[0];

function unusedHandler(): never {
  throw new Error("Unit tests do not invoke handlers");
}

const health = {
  method: "GET",
  url: "/health",
  schema: { response: { 200: Type.Literal("ok") } },
  handler: unusedHandler,
} satisfies RouteDefinition;

test("invalid declarations fail while compiling the route", () => {
  const cases: [RouteDefinition, RegExp][] = [
    [{ ...health, method: "get" } as unknown as RouteDefinition, /unsupported HTTP method/],
    [{ ...health, url: "health" }, /url must start/],
    [{ ...health, url: "/widgets/:id/file-:name" }, /whole-segment/],
    [{ ...health, url: "/widgets/:id/:id" }, /repeated path parameter 'id'/],
    [{ ...health, url: "/widgets/:id" }, /declare exactly the path parameters/],
    [{ ...health, url: "/widgets/:id", schema: { ...health.schema, params: Type.Object({ id: Type.Optional(Type.String()) }) } }, /required strings/],
    [{ ...health, schema: { ...health.schema, querystring: Type.Object({ limit: Type.Integer() }) } }, /querystring\.limit: expected a string/],
    [{ ...health, schema: { ...health.schema, headers: Type.Object({ "X-Mode": Type.String() }) } }, /lowercase/],
    [{ ...health, schema: { ...health.schema, headers: Type.Object({ authorization: Type.String() }) } }, /non-reserved/],
    [{ ...health, schema: { ...health.schema, body: Type.Object({}) } }, /does not accept a body schema/],
    [{ ...health, schema: { ...health.schema, operationId: " " } }, /operationId must be a nonempty string/],
    [{ ...health, schema: { response: {} } }, /at least one response/],
    [{ ...health, schema: { response: { 199: Type.String() } } }, /integer from 200 to 599/],
    [{ ...health, schema: { response: { 204: Type.String() } } }, /204 must use null/],
    [{ ...health, method: "HEAD" }, /200 must use null/],
    [{ ...health, url: "/openapi.json" }, /reserved for the OpenAPI document/],
    [{ ...health, schema: { response: { 200: Type.String({ pattern: "[" }) } } }, /GET \/health response 200/],
    [{ ...health, schema: { response: { 200: Type.Date() } } }, /GET \/health response 200/],
    [{ ...health, schema: { response: { 200: Type.Ref("other-schema") } } }, /references/],
  ];

  for (const [route, message] of cases) {
    assert.throws(() => compileRoute(route), message);
  }
});

test("route conflicts use method, URL shape, and placeholder names", () => {
  const widget = {
    ...health,
    url: "/widgets/:id",
    schema: { ...health.schema, params: Type.Object({ id: Type.String() }) },
  };
  const registered = [compileRoute(widget)];

  assert.doesNotThrow(() => checkConflicts(compileRoute({ ...widget, method: "POST" }), registered));
  assert.doesNotThrow(() => checkConflicts(compileRoute({ ...health, url: "/widgets/recent" }), registered));
  assert.throws(() => checkConflicts(compileRoute(widget), registered), /conflicts with GET \/widgets\/:id/);
  assert.throws(() => checkConflicts(compileRoute({
    ...widget,
    method: "DELETE",
    url: "/widgets/:name",
    schema: { ...health.schema, params: Type.Object({ name: Type.String() }) },
  }), registered), /conflicts with GET \/widgets\/:id/);
  assert.throws(() => checkConflicts(compileRoute({ ...widget, url: "/:id/recent" }), registered), /ambiguous overlap/);
});

test("string unions work for URL parameters, repeated query keys, and headers", () => {
  const direction = Type.Union([Type.Literal("asc"), Type.Literal("desc")]);
  const route = compileRoute({
    ...health,
    url: "/items/:direction",
    schema: {
      ...health.schema,
      params: Type.Object({ direction }),
      querystring: Type.Object({ sort: Type.Array(direction) }),
      headers: Type.Object({ "x-direction": direction }),
    },
  });

  assert.equal(route.request.params?.validate({ direction: "asc" }), true);
  assert.equal(route.request.querystring?.validate({ sort: ["asc", "desc"] }), true);
  assert.equal(route.request.headers?.validate({ "x-direction": "other" }), false);
  assert.throws(() => compileRoute({
    ...health,
    schema: { ...health.schema, querystring: Type.Object({ sort: Type.Union([direction, Type.Number()]) }) },
  }), /querystring\.sort: expected a string/);
});

test("OpenAPI operation IDs are unique even when their routes have different shapes", () => {
  const schema = { ...health.schema, operationId: "getHealth" };
  const route = compileRoute({ ...health, schema });

  assert.throws(() => checkConflicts(compileRoute({ ...health, url: "/status", schema }), [route]), /operationId 'getHealth'.*GET \/health/);
  assert.doesNotThrow(() => checkConflicts(compileRoute({ ...health, url: "/status" }), [route]));
});
