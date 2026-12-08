import assert from "node:assert/strict";
import test from "node:test";
import { Type as TypeBox } from "@sinclair/typebox";
import { Type } from "fastify-strict";
import { compileSchema } from "../../src/contract/schema";

test("Type.ClosedObject rejects extra fields and preserves options and input values", () => {
  const schema = Type.ClosedObject({
    widget: Type.ClosedObject({ count: Type.Integer() }),
  }, { description: "Widget request" });
  const { validate } = compileSchema(schema, "body");

  assert.equal(schema.description, "Widget request");
  assert.equal(validate({ widget: { count: 2 } }), true);
  assert.equal(validate({ widget: { count: 2, extra: true } }), false);
  assert.equal(validate({ widget: { count: 2 }, extra: true }), false);

  const wrongType = { widget: { count: "2" } };
  assert.equal(validate(wrongType), false);
  assert.deepEqual(wrongType, { widget: { count: "2" } });
});

test("transforms fail registration even when embedded in a JSON object schema", () => {
  const date = Type.Transform(Type.String()).Decode((value) => new Date(value)).Encode((value) => value.toISOString());
  const schema = Type.Object({ date });

  assert.throws(() => compileSchema(schema, "body"), /body: TypeBox transforms are unsupported/);
});

test("Type.Object preserves options and supports explicitly open objects", () => {
  const properties = { id: Type.String() };
  const open = compileSchema(Type.Object(properties, { description: "Order", additionalProperties: true }), "response");
  const strings = compileSchema(Type.Object(properties, { additionalProperties: Type.String() }), "response");

  assert.equal(open.schema.description, "Order");
  assert.equal(open.schema.additionalProperties, true);
  assert.equal(open.validate({ id: "one", extra: true }), true);
  assert.equal(strings.validate({ id: "one", extra: "value" }), true);
  assert.equal(strings.validate({ id: "one", extra: true }), false);
});

test("Type.Object uses the upstream TypeBox default of allowing extra fields", () => {
  const properties = { id: Type.String() };
  const open = compileSchema(Type.Object(properties), "response");

  assert.equal(Type.Object, TypeBox.Object);
  assert.equal(open.schema.additionalProperties, undefined);
  assert.equal(open.validate({ id: "one", extra: true }), true);
});
