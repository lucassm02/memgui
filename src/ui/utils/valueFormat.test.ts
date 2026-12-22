import assert from "node:assert/strict";
import test from "node:test";

import { detectFormat, isBinary, prettyJson } from "./valueFormat";

test("indents JSON like JSON.stringify", () => {
  const value = {
    text: 'a "b" {c}, [d]: \\',
    list: [1, -2.5e3, true, null, [], {}],
    nested: { empty: "", deep: [{ a: 1 }] }
  };
  const expected = JSON.stringify(value, null, 2);
  assert.equal(prettyJson(JSON.stringify(value)), expected);
  assert.equal(prettyJson(expected), expected);
});

test("keeps big numbers and repeated keys", () => {
  assert.equal(
    prettyJson('{"id":9007199254740993,"id":1.0}'),
    '{\n  "id": 9007199254740993,\n  "id": 1.0\n}'
  );
});

test("detects the format", () => {
  assert.equal(detectFormat(' {"a":1}'), "JSON");
  assert.equal(detectFormat("{a:1}"), "TEXT");
  assert.equal(detectFormat("5468"), "TEXT");
  assert.equal(detectFormat("<!DOCTYPE html><p>"), "HTML");
  assert.equal(detectFormat("<a/>"), "XML");
  assert.ok(isBinary("a\uFFFDb"));
});
