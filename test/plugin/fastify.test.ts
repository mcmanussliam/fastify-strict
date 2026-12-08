import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import {
  getOpenApiDocuments, fastifyStrict, Type, verifyApiExamples, type FastifyStrictOptions, type RouteRegistrar, type StrictVersionOptions,
} from "fastify-strict";

test("registers multiple versions in one call and honors the caller's Fastify prefix", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  app.get("/health", async () => "host route");
  app.register(fastifyStrict, {
    versions: [
      { major: 1, routes: () => undefined },
      { major: 2, exposeOpenApi: false, routes: () => undefined },
    ],
    prefix: "/internal",
  });
  app.register(fastifyStrict, {
    versions: [{ major: 3, routes: () => undefined }],
  });

  await app.ready();
  assert.equal(app.hasRoute({ method: "GET", url: "/health" }), true);
  assert.equal(app.hasRoute({ method: "GET", url: "/internal/api/v1/openapi.json" }), true);
  assert.equal(app.hasRoute({ method: "GET", url: "/internal/api/v2/openapi.json" }), false);
  assert.equal(app.hasRoute({ method: "GET", url: "/api/v1/openapi.json" }), false);
  assert.equal(app.hasRoute({ method: "GET", url: "/api/v3/openapi.json" }), true);
});

test("rejects duplicate majors inside one registration", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  app.register(fastifyStrict, {
    versions: [
      { major: 1, routes: () => undefined },
      { major: 1, routes: () => undefined },
    ],
  });

  await assert.rejects(async () => app.ready(), /major 1 is listed more than once/);
});

test("rejects a duplicate major even when its OpenAPI endpoint is disabled", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  const version = { major: 1, exposeOpenApi: false, routes: () => undefined };
  app.register(fastifyStrict, { versions: [version] });
  app.register(fastifyStrict, { versions: [version] });

  await assert.rejects(async () => app.ready(), /already registered at \/api\/v1/);
});

test("allows the same major under different caller prefixes", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  const version = { major: 1, routes: () => undefined };
  app.register(fastifyStrict, { versions: [version], prefix: "/internal" });
  app.register(fastifyStrict, { versions: [version] });

  await app.ready();
  assert.equal(app.hasRoute({ method: "GET", url: "/internal/api/v1/openapi.json" }), true);
  assert.equal(app.hasRoute({ method: "GET", url: "/api/v1/openapi.json" }), true);

  const documents = await getOpenApiDocuments(app);
  assert.deepEqual(Object.keys(documents), ["/api/v1", "/internal/api/v1"]);
});

test("seals registration when the routes callback finishes", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  let registrar: RouteRegistrar | undefined;
  app.register(fastifyStrict, {
    versions: [{
      major: 1,
      routes(api) {
        registrar = api;
      },
    }],
  });
  await app.ready();

  assert.ok(registrar);
  const { route } = registrar;
  assert.throws(() => route({
    method: "GET",
    url: "/health",
    schema: { response: { 200: Type.String() } },
    handler: () => ({ status: 200, body: "ok" }),
  }), /inside the routes callback/);
});

test("Fastify route observers receive the documented wire responses and operation ID", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  let metadata: unknown;
  let documentation: unknown;
  app.addHook("onRoute", (route) => {
    if (route.url === "/api/v1/items") {
      metadata = route.schema;
    }

    if (route.url === "/api/v1/openapi.json") {
      documentation = route.schema;
    }
  });

  app.register(fastifyStrict, {
    versions: [{
      major: 1,
      routes(api) {
        api.post({
          url: "/items",
          schema: { operationId: "createItems", body: Type.String(), response: { 200: Type.Null(), 204: null } },
          handler: () => ({ status: 204 }),
        });
      },
    }],
  });
  await app.ready();

  assert.ok(documentation && typeof documentation === "object" && "hide" in documentation);
  assert.equal(documentation.hide, true);
  assert.ok(metadata && typeof metadata === "object" && "operationId" in metadata && "response" in metadata);
  assert.equal(metadata.operationId, "createItems");
  const responses = metadata.response;
  assert.ok(responses && typeof responses === "object" && "200" in responses && "204" in responses);
  assert.deepEqual(responses[200], { description: "HTTP 200", content: { "application/json": { schema: { type: "null" } } } });
  assert.deepEqual(responses[204], { description: "HTTP 204 with no response body", type: "null" });
  assert.deepEqual(Object.keys(responses), ["200", "204", "400", "413", "415", "500"]);
});

test("method shortcuts register the same methods in Fastify and OpenAPI", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  const methods = ["delete", "get", "head", "options", "patch", "post", "put"] as const;
  app.register(fastifyStrict, {
    versions: [{
      major: 1,
      routes(api) {
        for (const method of methods) {
          api[method]({ url: "/items", schema: { response: { 204: null } }, handler: () => ({ status: 204 }) });
        }
      },
    }],
  });

  const documents = await getOpenApiDocuments(app);
  assert.deepEqual(Object.keys(documents["/api/v1"]?.paths["/items"] ?? {}), methods);
  for (const method of methods) {
    assert.equal(app.hasRoute({ method: method.toUpperCase(), url: "/api/v1/items" }), true);
  }
});

test("offline exports include hidden majors and return independent snapshots in prefix and route order", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  app.register(fastifyStrict, {
    versions: [
      { major: 2, routes: () => undefined },
      {
        major: 1,
        exposeOpenApi: false,
        routes(api) {
          for (const url of ["/z", "/a"]) {
            api.route({ method: "GET", url, schema: { response: { 200: Type.String() } }, handler: () => ({ status: 200, body: "ok" }) });
          }
        },
      },
    ],
  });

  const first = await getOpenApiDocuments(app);
  assert.deepEqual(Object.keys(first), ["/api/v1", "/api/v2"]);
  const document = first["/api/v1"];
  assert.ok(document);
  assert.deepEqual(Object.keys(document.paths), ["/a", "/z"]);
  assert.equal(app.hasRoute({ method: "GET", url: "/api/v1/openapi.json" }), false);

  delete document.paths["/a"];
  const second = await getOpenApiDocuments(app);
  assert.ok(second["/api/v1"]?.paths["/a"]?.get);
});

test("applies per-version titles and OpenAPI settings with plugin defaults", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  app.register(fastifyStrict, {
    title: "Default API",
    exposeOpenApi: false,
    versions: [
      { major: 1, routes: () => undefined },
      { major: 2, title: "Second API", exposeOpenApi: true, routes: () => undefined },
    ],
  });

  const documents = await getOpenApiDocuments(app);
  assert.equal(documents["/api/v1"]?.info.title, "Default API");
  assert.equal(documents["/api/v2"]?.info.title, "Second API");
  assert.equal(app.hasRoute({ method: "GET", url: "/api/v1/openapi.json" }), false);
  assert.equal(app.hasRoute({ method: "GET", url: "/api/v2/openapi.json" }), true);
});

test("rejects invalid plugin options", async (t) => {
  const cases: { name: string; options: unknown; error: RegExp }[] = [
    { name: "missing versions", options: {}, error: /At least one API version is required/ },
    { name: "legacy major", options: { major: 1, routes: () => undefined }, error: /Use `versions: \[\{ major, routes \}\]`/ },
    { name: "empty versions", options: { versions: [] }, error: /At least one API version is required/ },
    { name: "invalid major", options: { versions: [{ major: 0, routes: () => undefined }] }, error: /major must be a positive safe integer/ },
    { name: "unknown version field", options: { versions: [{ major: 1, routes: () => undefined, extra: true }] }, error: /unknown field 'extra'/ },
    { name: "invalid title", options: { versions: [{ major: 1, title: " ", routes: () => undefined }] }, error: /title must be a nonempty string/ },
    {
      name: "invalid exposeOpenApi",
      options: { versions: [{ major: 1, exposeOpenApi: "yes", routes: () => undefined }] },
      error: /exposeOpenApi must be a boolean/,
    },
    { name: "missing routes", options: { versions: [{ major: 1 }] }, error: /routes must be a function/ },
  ];

  for (const { name, options, error } of cases) {
    const app = Fastify();
    t.after(() => app.close());
    app.register(fastifyStrict, options as FastifyStrictOptions);
    await assert.rejects(async () => app.ready(), error, name);
  }
});

test("runs async version callbacks in declaration order before serving their routes", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  const order: string[] = [];
  app.register(fastifyStrict, {
    versions: [
      {
        major: 1,
        async routes(api) {
          await Promise.resolve();
          order.push("v1");
          api.get({ url: "/health", schema: { response: { 200: Type.String() } }, handler: () => ({ status: 200, body: "v1" }) });
        },
      },
      {
        major: 2,
        async routes(api) {
          order.push("v2");
          api.get({ url: "/health", schema: { response: { 200: Type.String() } }, handler: () => ({ status: 200, body: "v2" }) });
        },
      },
    ],
  });

  const documents = await getOpenApiDocuments(app);
  assert.deepEqual(order, ["v1", "v2"]);
  assert.deepEqual(Object.keys(documents), ["/api/v1", "/api/v2"]);
});

test("verifies examples across every mounted version", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  app.register(fastifyStrict, {
    versions: [1, 2].map((major): StrictVersionOptions => ({
      major,
      routes(api) {
        api.get({
          url: "/ping",
          schema: { response: { 200: Type.Literal(`pong${major}`) } },
          examples: { ok: { response: { status: 200, body: `pong${major}` } } },
          handler: () => ({ status: 200, body: `pong${major}` }),
        });
      },
    })),
  });

  assert.equal(await verifyApiExamples(app), 2);
});

test("leaves errors raised by host hooks to the host error handler", async (t) => {
  const app = Fastify();
  t.after(() => app.close());

  app.setErrorHandler((_error, _request, reply) => reply.code(418).send({ handled: true }));
  app.addHook("preHandler", async () => {
    throw new Error("host hook");
  });
  app.register(fastifyStrict, {
    versions: [{
      major: 1,
      routes(api) {
        api.get({ url: "/health", schema: { response: { 200: Type.String() } }, handler: () => ({ status: 200, body: "ok" }) });
      },
    }],
  });
  await app.ready();

  const response = await app.inject({ method: "GET", url: "/api/v1/health" });
  assert.equal(response.statusCode, 418);
  assert.deepEqual(response.json(), { handled: true });
});
