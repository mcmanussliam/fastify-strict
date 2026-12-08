import type { RouteRegistrar } from "../contract/route";
import { isRecord } from "../contract/schema";

/** One API major declared in `FastifyStrictOptions.versions`. */
export interface StrictVersionOptions {
  /** Positive integer used in the URL. For example, `1` mounts at `/api/v1` inside the current Fastify prefix. */
  major: number;

  /**
   * Title of this major's OpenAPI document.
   * Defaults to `FastifyStrictOptions.title`.
   */
  title?: string;

  /**
   * Serves `GET /openapi.json` under this major's prefix.
   * Defaults to `FastifyStrictOptions.exposeOpenApi`.
   */
  exposeOpenApi?: boolean;

  /** Declares routes during startup. An async callback can await setup before registering them. */
  routes: (api: RouteRegistrar) => void | Promise<void>;
}

/** Options for one `app.register(fastifyStrict, options)` call. */
export interface FastifyStrictOptions {
  /**
   * Title used by majors that do not declare their own.
   * @default "API"
   */
  title?: string;

  /**
   * Serves `GET /openapi.json` for majors that do not declare their own.
   * @default true
   */
  exposeOpenApi?: boolean;

  /**
   * API majors to mount in this registration. Every major is mounted at `<prefix>/api/v<major>`.
   *
   * Registering multiple majors together keeps startup, docs, and example verification in one
   * place. Register the plugin again only when you want a different Fastify prefix.
   */
  versions: readonly StrictVersionOptions[];
}

/** Validated version options with plugin defaults applied. */
export interface VersionDefinition {
  major: number;

  title: string;

  exposeOpenApi: boolean;

  routes: (api: RouteRegistrar) => void | Promise<void>;
}

const versionFields = new Set(["major", "title", "exposeOpenApi", "routes"]);

function isRoutes(value: unknown): value is VersionDefinition["routes"] {
  return typeof value === "function";
}

export function readVersionOptions(options: FastifyStrictOptions): VersionDefinition[] {
  if (!isRecord(options)) {
    throw new TypeError("fastifyStrict options must be an object");
  }

  const { title = "API", exposeOpenApi = true, versions } = options;
  if (typeof title !== "string" || title.trim() === "") {
    throw new TypeError("API title must be a nonempty string");
  }

  if (typeof exposeOpenApi !== "boolean") {
    throw new TypeError("exposeOpenApi must be a boolean");
  }

  if (!Array.isArray(versions)) {
    if ("major" in options || "routes" in options) {
      throw new TypeError("Use `versions: [{ major, routes }]` instead of top-level `major` and `routes`");
    }

    throw new TypeError("At least one API version is required");
  }

  if (versions.length === 0) {
    throw new TypeError("At least one API version is required");
  }

  const seen = new Set<number>();
  return Array.from(versions, (version, index) => {
    const label = `versions[${index}]`;
    if (!isRecord(version)) {
      throw new TypeError(`${label} must be an object`);
    }

    const unknown = Object.keys(version).find((key) => !versionFields.has(key));
    if (unknown !== undefined) {
      throw new TypeError(`${label}: unknown field '${unknown}'`);
    }

    const { major, routes } = version;
    const versionTitle = version.title ?? title;
    const versionExposeOpenApi = version.exposeOpenApi ?? exposeOpenApi;
    if (typeof major !== "number" || !Number.isSafeInteger(major) || major < 1) {
      throw new TypeError(`${label}.major must be a positive safe integer`);
    }

    if (seen.has(major)) {
      throw new TypeError(`${label}.major: API major ${major} is listed more than once`);
    }

    seen.add(major);
    if (typeof versionTitle !== "string" || versionTitle.trim() === "") {
      throw new TypeError(`${label}.title must be a nonempty string`);
    }

    if (typeof versionExposeOpenApi !== "boolean") {
      throw new TypeError(`${label}.exposeOpenApi must be a boolean`);
    }

    if (!isRoutes(routes)) {
      throw new TypeError(`${label}.routes must be a function`);
    }

    return {
      major,
      title: versionTitle,
      exposeOpenApi: versionExposeOpenApi,
      routes,
    };
  });
}
