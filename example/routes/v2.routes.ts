import { type RouteRegistrar, Type } from "fastify-strict";

export function registerV2Routes(api: RouteRegistrar) {
  api.post({
    url: "/quote",
    schema: {
      operationId: "quoteStarterKitV2",
      body: Type.ClosedObject({ quantity: Type.Integer({ minimum: 1, maximum: 100 }) }),
      response: { 200: Type.ClosedObject({ total: Type.Integer({ minimum: 0 }) }) },
    },
    examples: {
      twoStarterKits: {
        body: { quantity: 2 },
        response: { status: 200, body: { total: 2400 } },
      },
    },
    handler({ body }) {
      return { status: 200, body: { total: body.quantity * 1200 } };
    },
  });
}
