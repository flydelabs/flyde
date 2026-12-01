import * as assert from "assert";
import * as path from "path";
import { parse } from "yaml";
import { flowImportEdits, FileMove } from "../flowImportEdits";

const root = path.resolve("rename-test-project");
const at = (name: string) => path.join(root, name);
const file = (relative: string) => ({ type: "file", data: relative });
const pkg = { type: "package", data: "@flyde/nodes" };
const node = (...sources: object[]) => ({ instances: sources.map(source => ({ source })) });

function rewrite(text: string, flow: string, moves: FileMove[]) {
  const edits = flowImportEdits(text, at(flow), moves);
  for (const edit of edits.sort((a, b) => b.start - a.start))
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return text;
}

suite("Local flow imports during a workspace rename", () => {
  test("replaces only the path scalar, preserving comments and unsaved text", () => {
    const text = "node:\n  instances:\n    - source: {type: file, data: './old.flyde.ts'} # keep\n# unsaved note\n";
    const output = rewrite(text, "main.flyde", [{ from: at("old.flyde.ts"), to: at("new #1/child.flyde.ts") }]);
    assert.strictEqual(output, text.replace("'./old.flyde.ts'", '"./new #1/child.flyde.ts"'));
  });

  test("rebases external paths of a moved flow and leaves package references alone", () => {
    const flow = { node: node(file("../dep.flyde.ts"), pkg), imports: { "../dep.flyde.ts": ["Dep"], "pkg/name": ["Other"] } };
    const moved = parse(rewrite(JSON.stringify(flow), "a/main.flyde", [{ from: at("a/main.flyde"), to: at("b/c/main.flyde") }]));
    assert.deepStrictEqual(moved.node.instances.map((i: any) => i.source), [file("../../dep.flyde.ts"), pkg]);
    assert.deepStrictEqual(moved.imports, { "../../dep.flyde.ts": ["Dep"], "pkg/name": ["Other"] });
  });

  test("moves a directory and a dependency in one operation, including inline flows", () => {
    const flow = { node: node({ type: "inline", data: node(file("./sibling.flyde"), file("../lib/helper.flyde.js")) }) };
    const moves = [{ from: at("a"), to: at("nested/a") }, { from: at("lib"), to: at("shared/lib") }];
    const moved = parse(rewrite(JSON.stringify(flow), "a/main.flyde", moves));
    assert.deepStrictEqual(moved.node.instances[0].source.data, node(file("./sibling.flyde"), file("../../shared/lib/helper.flyde.js")));
  });

  test("ignores a sibling directory with the same prefix and unrelated config data", () => {
    const flow = { node: { instances: [{ source: file("./lib-extra/child.flyde"), config: { source: file("./lib/example.flyde") } }] } };
    const input = JSON.stringify(flow);
    assert.strictEqual(rewrite(input, "main.flyde", [{ from: at("lib"), to: at("old") }]), input);
  });

  test("does not rewrite invalid YAML", () => {
    assert.deepStrictEqual(flowImportEdits("node: [", at("a.flyde"), [{ from: at("a.flyde"), to: at("new/a.flyde") }]), []);
  });
});
