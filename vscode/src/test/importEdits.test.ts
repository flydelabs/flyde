import assert = require("assert");
import { parse } from "yaml";
import { importEdits, Move } from "../importEdits";

const importer = "/src/a.flyde";
const move = { from: "/src/Add.flyde.js", to: "/lib/Add.flyde.js" };
function apply(raw: string, ...moves: Move[]) {
  return importEdits(raw, importer, moves)
    .sort((a, b) => b.start - a.start)
    .reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), raw);
}

suite("Import edits during rename", () => {
  test("updates just the key in an unsaved legacy flow", () => {
    const raw = "imports:\r\n  ./Add.flyde.js: [Add] # local\r\n  '@flyde/nodes': [Delay]\r\n# unsaved\r\n";
    assert.strictEqual(apply(raw, move), raw.replace("./Add.flyde.js", '"../lib/Add.flyde.js"'));
  });

  test("updates inline file sources, leaving packages and config alone", () => {
    const raw = [
      "node:",
      "  instances:",
      "    - source: {type: package, data: ./Add.flyde.js}",
      "    - source:",
      "        type: inline",
      "        data:",
      "          instances:",
      "            - source: {type: file, data: Add.flyde.js}",
      "              config: {type: file, data: Add.flyde.js}",
    ].join("\n");
    assert.strictEqual(apply(raw, move), raw.replace("source: {type: file, data: Add.flyde.js}",
      'source: {type: file, data: "../lib/Add.flyde.js"}'));
  });

  test("moves the importing flow independently", () => {
    const raw = "imports: {bob.flyde.ts: Bob, ../shared/Sub.flyde: Sub}";
    assert.deepStrictEqual(parse(apply(raw, { from: importer, to: "/dest/a.flyde" })).imports,
      { ["../src/bob.flyde.ts"]: "Bob", ["../shared/Sub.flyde"]: "Sub" });
  });

  test("moving the whole folder leaves siblings unchanged", () => {
    const raw = "imports: {./Add.flyde.js: Add}";
    assert.strictEqual(apply(raw, { from: "/src", to: "/new" }), raw);
  });

  test("maps both sides of a folder swap only once", () => {
    const raw = "imports: {../left/a.flyde: A, ../right/a.flyde: B}";
    assert.deepStrictEqual(parse(apply(raw, { from: "/left", to: "/right" },
      { from: "/right", to: "/left" })).imports, { ["../right/a.flyde"]: "A", ["../left/a.flyde"]: "B" });
  });

  test("refuses collisions before returning edits", () => {
    assert.throws(() => apply("imports: {./Add.flyde.js: Add, ../lib/Add.flyde.js: Other}", move),
      /Ambiguous/);
  });

  test("skips incomplete YAML, unrelated moves and similar folder names", () => {
    for (const raw of ["imports: [", "imports: {../src2/Add.flyde.js: Add}", "# notes"]) {
      assert.strictEqual(apply(raw, move), raw);
    }
  });

  test("escapes YAML punctuation in the new name", () => {
    const result = apply("imports: {./Add.flyde.js: Add}", { ...move, to: "/src/a #1.flyde.js" });
    assert.deepStrictEqual(parse(result).imports, { ["./a #1.flyde.js"]: "Add" });
  });
});
