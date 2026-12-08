import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "fastify-strict";
import { checkInput, decodeQuery, InvalidRequest, projectHeaders, rejectDuplicateHeaders, supportsJson } from "../../src/contract/input";
import { compileSchema } from "../../src/contract/schema";

test("query decoding preserves scalars and supports explicit repeated-key arrays", () => {
  const fields = { tag: { type: "array" } };
  const query = decodeQuery("/items?tag=red+blue&tag=%252B&quantity=2&flag", fields);

  assert.deepEqual({ ...query }, { tag: ["red blue", "%2B"], quantity: "2", flag: "" });
  assert.deepEqual(decodeQuery("/items?tag=one", fields).tag, ["one"]);
  assert.deepEqual(decodeQuery("/items?quantity=1&quantity=2", fields).quantity, ["1", "2"]);
  assert.throws(() => decodeQuery("/items?bad=%GG", fields), InvalidRequest);
});

test("passes only declared headers and detects repeated values in raw HTTP headers", () => {
  const declared = new Set(["x-mode"]);
  const incoming = { "x-mode": "strict", "user-agent": "example" };

  assert.deepEqual({ ...projectHeaders(incoming, [...declared]) }, { "x-mode": "strict" });
  assert.doesNotThrow(() => rejectDuplicateHeaders(["Accept", "json", "Accept", "text"], declared));
  assert.throws(() => rejectDuplicateHeaders(["X-Mode", "strict", "x-mode", "strict"], declared), InvalidRequest);
});

test("rechecking input reports the location and pointer for a value changed by a hook", () => {
  const body = compileSchema(Type.Object({ count: Type.Integer() }), "body");

  assert.doesNotThrow(() => checkInput(body, { count: 2 }, "body"));
  assert.throws(() => checkInput(body, { count: "2" }, "body"), (error: unknown) => {
    assert.ok(error instanceof InvalidRequest);
    assert.deepEqual(error.issues, [{ location: "body", path: "/count", message: "must be integer" }]);
    return true;
  });
});

test("accepts JSON media-type parameters and enforces the JSON charset and content encoding", () => {
  assert.equal(supportsJson('application/json; profile="quotes"; charset="UTF-8"', "identity"), true);
  assert.equal(supportsJson("application/json", undefined), true);
  assert.equal(supportsJson("application/json; charset=ISO-8859-1", undefined), false);
  assert.equal(supportsJson("application/json", "gzip"), false);
  assert.equal(supportsJson("application/problem+json", undefined), false);
  assert.equal(supportsJson("invalid", undefined), false);
});
