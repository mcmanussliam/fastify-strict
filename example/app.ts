import Fastify from "fastify";
import { fastifyStrict } from "fastify-strict";
import { registerV1Routes } from "./routes/v1.routes";
import { registerV2Routes } from "./routes/v2.routes";

/**
 * Creates the app used by `npm run example`.
 *
 * @example
 * ```sh
 * curl http://127.0.0.1:3000/api/v1/quote \
 *   -H 'Content-Type: application/json' -d '{"quantity":2}'
 *
 * curl http://127.0.0.1:3000/api/v2/quote \
 *   -H 'Content-Type: application/json' -d '{"quantity":2}'
 * ```
 */
export function register() {
  const app = Fastify();

  app.register(fastifyStrict, {
    title: "example",
    versions: [
      { major: 1, routes: registerV1Routes, exposeOpenApi: true },
      { major: 2, routes: registerV2Routes, exposeOpenApi: true  },
    ],
  });

  return app;
}

if (require.main === module) {
  const app = register();

  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isSafeInteger(port) || port < 1) {
    throw new Error("`PORT` must be a positive integer");
  }

  void app.listen({ host: "127.0.0.1", port }).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
