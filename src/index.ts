export { fastifyStrict } from "./plugin/fastify";
export { getOpenApiDocuments, verifyApiExamples } from "./plugin/registry";
export type { FastifyStrictOptions, StrictVersionOptions } from "./plugin/options";
export type {
  HttpMethod, ResponseSchemas, RouteExample, RouteInput, RouteRegistrar, RouteResponse, StrictRoute, StrictRouteOptions, StrictRouteSchema,
} from "./contract/route";
export type { OpenApiDocument } from "./openapi/document";
export { Type } from "./contract/schema";
