import type { FastifyPluginAsync, FastifySchema } from "fastify";
import { checkConflicts, compileRoute, openApiPath, type HttpMethod, type RegisteredRoute, type RouteRegistrar } from "../contract/route";
import { buildOpenApi } from "../openapi/document";
import { handleError, sendJson } from "./errors";
import { readVersionOptions, type FastifyStrictOptions } from "./options";
import { mountedApiExists, setMountedApi } from "./registry";
import { registerRoute } from "./route";

/**
 * Mounts one or more strict API majors in Fastify. For example, major `1` serves its contracts
 * under `/api/v1`. All majors share one plugin registration and one scoped error handler.
 *
 * Each major serves `/openapi.json` by default. Host hooks still run through the normal Fastify
 * lifecycle, and errors raised by host hooks remain the host's responsibility.
 *
 * This plugin is intentionally encapsulated: it does not use `fastify-plugin`. Routes, hooks,
 * and error handling stay inside the registered scope (including any parent prefix), while
 * `getOpenApiDocuments` and `verifyApiExamples` read the shared registry.
 *
 * @throws During Fastify startup if an option, route contract, or route conflict is invalid.
 * @example
 * ```ts
 * import Fastify from "fastify";
 * import { fastifyStrict, Type } from "fastify-strict";
 *
 * const app = Fastify();
 * app.register(fastifyStrict, {
 *   title: "Example API",
 *   versions: [
 *     { major: 1, routes: v1Routes },
 *     { major: 2, routes: v2Routes, exposeOpenApi: false },
 *   ],
 * });
 * ```
 */
const plugin: FastifyPluginAsync<FastifyStrictOptions> = async function fastifyStrict(app, options) {
  const versions = readVersionOptions(options);

  app.setErrorHandler(handleError);

  for (const version of versions) {
    await app.register(async function versionScope(scope) {
      if (mountedApiExists(scope.server, scope.prefix)) {
        throw new Error(`A strict API is already registered at ${scope.prefix}`);
      }

      const registered: RegisteredRoute[] = [];
      let acceptingRoutes = true;
      function route(definition: Parameters<typeof compileRoute>[0]): void {
        if (!acceptingRoutes) {
          throw new Error(`Register strict routes inside the routes callback for ${scope.prefix}`);
        }

        const compiled = compileRoute(definition);
        checkConflicts(compiled, registered);
        registerRoute(scope, compiled);
        registered.push(compiled);
      }

      function withMethod(method: HttpMethod): RouteRegistrar["get"] {
        return (definition) => {
          route({ ...definition, method });
        };
      }

      const registrar: RouteRegistrar = {
        route,
        get: withMethod("GET"),
        post: withMethod("POST"),
        put: withMethod("PUT"),
        patch: withMethod("PATCH"),
        delete: withMethod("DELETE"),
        head: withMethod("HEAD"),
        options: withMethod("OPTIONS"),
      };

      try {
        await version.routes(registrar);
      } finally {
        acceptingRoutes = false;
      }

      const document = buildOpenApi(version.title, version.major, scope.prefix, registered);
      if (version.exposeOpenApi) {
        const json = JSON.stringify(document);
        const schema: FastifySchema & { hide: true } = { hide: true };
        scope.get(openApiPath, { exposeHeadRoute: false, schema }, (_request, reply) => sendJson(reply, 200, json));
      }

      setMountedApi(scope.server, scope.prefix, { document, examples: registered.flatMap((route) => route.examples) });
    }, { prefix: `/api/v${version.major}` });
  }
};

Object.defineProperty(plugin, Symbol.for("fastify.display-name"), { value: "fastify-strict" });

export { plugin as fastifyStrict };
