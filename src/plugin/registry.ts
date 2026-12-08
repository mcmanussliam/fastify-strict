import type { FastifyInstance } from "fastify";
import { verifyExample, type RegisteredExample } from "../contract/examples";
import type { OpenApiDocument } from "../openapi/document";

interface ContractApp {
  server: object;

  ready(): PromiseLike<unknown>;
}

export interface MountedApi {
  document: OpenApiDocument;

  examples: readonly RegisteredExample[];
}

/**
 * Documents and examples are stored per underlying Node server. That lets `getOpenApiDocuments`
 * and `verifyApiExamples` see every registration, even when the plugin is mounted inside a
 * prefixed parent scope.
 */
const mountedApis = new WeakMap<object, Map<string, MountedApi>>();

function comparePrefixes([left]: readonly [string, unknown], [right]: readonly [string, unknown]): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function mountedEntries(server: object): [string, MountedApi][] {
  return [...(mountedApis.get(server) ?? [])].sort(comparePrefixes);
}

export function mountedApiExists(server: object, prefix: string): boolean {
  return mountedApis.get(server)?.has(prefix) ?? false;
}

export function setMountedApi(server: object, prefix: string, api: MountedApi): void {
  const mounted = mountedApis.get(server) ?? new Map<string, MountedApi>();
  mounted.set(prefix, api);
  mountedApis.set(server, mounted);
}

/**
 * Returns OpenAPI snapshots keyed by the full API prefix, such as `/api/v1`.
 * Works before listening and includes majors with `exposeOpenApi: false`.
 *
 * Discard or edit the returned snapshots freely. The caller owns closing the app.
 *
 * @throws If Fastify startup fails.
 * @example
 * ```ts
 * const { "/api/v1": v1 } = await getOpenApiDocuments(app);
 * console.log(JSON.stringify(v1, null, 2));
 * ```
 */
export async function getOpenApiDocuments(app: ContractApp): Promise<Record<string, OpenApiDocument>> {
  await app.ready();
  return Object.fromEntries(mountedEntries(app.server).map(([prefix, { document }]) => [prefix, structuredClone(document)]));
}

/**
 * Replays the registered examples and checks each status and exact response body.
 *
 * Pass a test app. Fastify runs its handlers and hooks during replay. Examples from every
 * mounted version are verified.
 *
 * @returns The number of examples replayed successfully.
 * @throws If startup fails or an example's response differs.
 * @example
 * ```ts
 * const app = createTestApp();
 * try {
 *   console.log(await verifyApiExamples(app));
 * } finally {
 *   await app.close();
 * }
 * ```
 */
export async function verifyApiExamples(app: ContractApp & Pick<FastifyInstance, "inject">): Promise<number> {
  await app.ready();
  let count = 0;
  for (const [prefix, { examples }] of mountedEntries(app.server)) {
    for (const example of examples) {
      await verifyExample(app, prefix, example);
      count++;
    }
  }

  return count;
}
