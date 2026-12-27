import { strict as assert } from "assert";
import { resolve } from "path";
import { getFlowImportEdits, type FileMove } from "../flowImports";

function move(from: string, to: string): FileMove {
  return { oldPath: resolve(from), newPath: resolve(to) };
}

function update(text: string, flow: string, ...moves: FileMove[]) {
  const edits = getFlowImportEdits(text, resolve(flow), moves);
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  }
  return text;
}

suite("Flow imports after file moves", () => {
  test("updates only matching file sources, including inside inline nodes", () => {
    const text = `node:
  instances:
    - type: code
      source:
        type: file
        data: ./Add.flyde.ts # first use
      config: { value: ./Add.flyde.ts }
    - type: visual
      source:
        type: inline
        data:
          instances:
            - source: { type: file, data: Add.flyde.ts }
    - source: { type: file, data: other/Add.flyde.ts }
    - source: { type: package, data: Add.flyde.ts }
    - source: { type: custom, data: Add.flyde.ts }
`;
    const result = update(
      text,
      "Main.flyde",
      move("Add.flyde.ts", "math/Add.flyde.ts")
    );
    assert.equal(
      result,
      text
        .replace("data: ./Add.flyde.ts", 'data: "./math/Add.flyde.ts"')
        .replace("file, data: Add.flyde.ts", 'file, data: "math/Add.flyde.ts"')
    );
  });

  test("rebases imports from the new flow location across a batch of moves", () => {
    const text = `node:
  instances:
    - source: { type: file, data: ./Child.flyde }
    - source: { type: file, data: ../shared/Add.flyde.js }
    - source: { type: file, data: ../shared2/Add.flyde.js }
`;
    const result = update(
      text,
      "flows/new/Main.flyde",
      move("flows/Main.flyde", "flows/new/Main.flyde"),
      move("flows/Child.flyde", "flows/new/Child.flyde"),
      move("shared", "lib")
    );
    assert.equal(
      result,
      text
        .replace("../shared/Add.flyde.js", '"../../lib/Add.flyde.js"')
        .replace("../shared2/Add.flyde.js", '"../../shared2/Add.flyde.js"')
    );
  });

  test("updates legacy import keys without migrating the flow", () => {
    const text = `imports:
  ./Child.flyde: Child
  "@flyde/nodes": [Add]
node:
  instances: [{ nodeId: Child }]
`;
    const result = update(
      text,
      "Main.flyde",
      move("Child.flyde", "dir #1/Renamed.flyde")
    );
    assert.equal(
      result,
      text.replace("./Child.flyde", '"./dir #1/Renamed.flyde"')
    );
  });

  test("keeps distinct legacy keys that refer to the same file", () => {
    const text = `imports:
  ./Sub.flyde.ts: Sub
  Sub.flyde.ts: [Sub]
node:
  instances: [{ nodeId: Sub }]
`;
    const result = update(
      text,
      "flows/Main.flyde",
      move("flows/Sub.flyde.ts", "Sub.flyde.ts")
    );
    assert.ok(result.includes('"../Sub.flyde.ts": Sub'));
    assert.ok(result.includes('"./../Sub.flyde.ts": [Sub]'));
  });

  test("leaves invalid YAML alone", () => {
    const text = "imports: { Add.flyde.ts: Add }\nnode: { instances: [";
    assert.equal(
      update(text, "Main.flyde", move("Add.flyde.ts", "lib/Add.flyde.ts")),
      text
    );
  });
});
