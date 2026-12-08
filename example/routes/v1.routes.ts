import { type RouteRegistrar, Type } from "fastify-strict";

export function registerV1Routes(api: RouteRegistrar) {
  api.post({
    url: "/quote",
    schema: {
      operationId: "quoteStarterKit",
      body: Type.ClosedObject({ quantity: Type.Integer({ minimum: 1, maximum: 100 }) }),
      response: { 200: Type.ClosedObject({ totalInPence: Type.Integer({ minimum: 0 }) }) },
    },
    examples: {
      twoStarterKits: {
        body: { quantity: 2 },
        response: { status: 200, body: { totalInPence: 2400 } },
      },
    },
    handler({ body }) {
      return { status: 200, body: { totalInPence: body.quantity * 1200 } };
    },
  });
}
