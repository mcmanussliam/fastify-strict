import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "fastify-strict";
import { compileRoute } from "../../src/contract/route";

const route = {
  method: "POST",
  url: "/orders/:id",
  schema: {
    params: Type.Object({ id: Type.String() }),
    querystring: Type.Object({ tag: Type.Array(Type.String()) }),
    headers: Type.Object({ "x-region": Type.Literal("uk") }),
    body: Type.Object({ quantity: Type.Integer({ minimum: 1 }) }),
    response: { 204: null },
  },
  handler() {
    return { status: 204 };
  },
} as const;

const example = {
  params: { id: "north/one" },
  query: { tag: ["red blue", "+"] },
  headers: { "x-region": "uk" },
  body: { quantity: 2 },
  response: { status: 204 },
};

test("compiles a named request example into a URL, JSON payload, and expected reply", () => {
  const exampleRoute = compileRoute({ ...route, examples: { order: example } });
  const registered = exampleRoute.examples[0];

  assert.equal(registered?.name, "order");
  assert.equal(registered.url, "/orders/north%2Fone?tag=red+blue&tag=%2B");
  assert.equal(registered.payload, '{"quantity":2}');
  assert.deepEqual({ ...registered.headers }, { "x-region": "uk" });
  assert.deepEqual(registered.response, { status: 204 });
});

test("invalid examples report the route, example name, and offending field or status", () => {
  assert.throws(() => compileRoute({
    ...route,
    examples: { bad: { ...example, body: { quantity: 0 } } },
  }), /POST \/orders\/:id example 'bad': body\/quantity must be >= 1/);

  assert.throws(() => compileRoute({
    ...route,
    examples: { bad: { ...example, query: { tag: [] } } },
  }), /example 'bad': query.tag needs at least one value/);

  assert.throws(() => compileRoute({
    ...route,
    examples: { bad: { ...example, response: { status: 200 } } },
  }), /example 'bad': Handler returned undeclared status 200/);
});
