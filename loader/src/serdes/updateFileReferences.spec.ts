import { assert } from "chai";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import * as yaml from "yaml";
import { resolveFlowByPath } from "../resolver/server/resolveFlowServer";
import {
  FileMove,
  getMovedPath,
  updateFlowFileReferences,
} from "./updateFileReferences";

const root = "/project";
const p = (...parts: string[]) => join(root, ...parts);

const flowWithFileRef = (data: string, extra = "") => `imports: {}
node:
  id: Parent
  instances:
    - id: child-ins
      nodeId: Child
      type: visual
      inputConfig: {}
      pos: { x: 0, y: 0 }
      source:
        type: file
        data: ${data}
    - id: add-ins
      nodeId: Add
      type: code
      inputConfig: {}
      config: {}
      pos: { x: 0, y: 0 }
      source:
        type: package
        data: "@flyde/nodes"${extra}
  connections: []
  inputs: {}
  outputs: {}
`;

const fileRefs = (contents: string) => {
  const refs: string[] = [];
  yaml.visit(yaml.parseDocument(contents), {
    Pair(_, pair) {
      if (
        yaml.isScalar(pair.key) &&
        pair.key.value === "source" &&
        yaml.isMap(pair.value) &&
        pair.value.get("type") === "file"
      ) {
        refs.push(pair.value.get("data") as string);
      }
    },
  });
  return refs;
};

describe("getMovedPath", () => {
  it("maps a moved file", () => {
    assert.equal(
      getMovedPath(p("a.flyde"), [
        { oldPath: p("a.flyde"), newPath: p("sub", "a.flyde") },
      ]),
      p("sub", "a.flyde")
    );
  });

  it("maps files inside a moved directory", () => {
    assert.equal(
      getMovedPath(p("nodes", "deep", "a.flyde"), [
        { oldPath: p("nodes"), newPath: p("lib", "flows") },
      ]),
      p("lib", "flows", "deep", "a.flyde")
    );
  });

  it("does not map files with a common name prefix", () => {
    assert.equal(
      getMovedPath(p("nodes-old", "a.flyde"), [
        { oldPath: p("nodes"), newPath: p("lib") },
      ]),
      p("nodes-old", "a.flyde")
    );
  });
});

describe("updateFlowFileReferences", () => {
  it("updates a reference to a moved file", () => {
    const flow = flowWithFileRef("./Child.flyde");
    const updated = updateFlowFileReferences(
      flow,
      p("Parent.flyde"),
      p("Parent.flyde"),
      [{ oldPath: p("Child.flyde"), newPath: p("nested", "Child.flyde") }]
    );
    assert.deepEqual(fileRefs(updated!), ["./nested/Child.flyde"]);
  });

  it("updates references when the flow itself is moved", () => {
    const flow = flowWithFileRef("./Child.flyde");
    const moves: FileMove[] = [
      { oldPath: p("Parent.flyde"), newPath: p("flows", "Parent.flyde") },
    ];
    const updated = updateFlowFileReferences(
      flow,
      p("Parent.flyde"),
      getMovedPath(p("Parent.flyde"), moves),
      moves
    );
    assert.deepEqual(fileRefs(updated!), ["../Child.flyde"]);
  });

  it("keeps references when the flow and its import move together", () => {
    const flow = flowWithFileRef("./Child.flyde");
    const moves: FileMove[] = [{ oldPath: p("flows"), newPath: p("other") }];
    const updated = updateFlowFileReferences(
      flow,
      p("flows", "Parent.flyde"),
      getMovedPath(p("flows", "Parent.flyde"), moves),
      moves
    );
    assert.isUndefined(updated);
  });

  it("handles references without a leading ./ and parent directories", () => {
    const flow = flowWithFileRef("../shared/Child.flyde.ts");
    const updated = updateFlowFileReferences(
      flow,
      p("flows", "Parent.flyde"),
      p("flows", "Parent.flyde"),
      [{ oldPath: p("shared"), newPath: p("flows", "lib") }]
    );
    assert.deepEqual(fileRefs(updated!), ["./lib/Child.flyde.ts"]);

    const flow2 = flowWithFileRef("Child.flyde");
    const updated2 = updateFlowFileReferences(
      flow2,
      p("Parent.flyde"),
      p("Parent.flyde"),
      [{ oldPath: p("Child.flyde"), newPath: p("a", "b", "Renamed.flyde") }]
    );
    assert.deepEqual(fileRefs(updated2!), ["./a/b/Renamed.flyde"]);
  });

  it("returns undefined when nothing changed", () => {
    const flow = flowWithFileRef("./Child.flyde");
    assert.isUndefined(
      updateFlowFileReferences(flow, p("Parent.flyde"), p("Parent.flyde"), [
        { oldPath: p("Unrelated.flyde"), newPath: p("x", "Unrelated.flyde") },
      ])
    );
  });

  it("does not touch package references", () => {
    const flow = flowWithFileRef("./Child.flyde");
    const updated = updateFlowFileReferences(
      flow,
      p("Parent.flyde"),
      p("sub", "Parent.flyde"),
      [{ oldPath: p("Parent.flyde"), newPath: p("sub", "Parent.flyde") }]
    );
    assert.include(updated!, 'data: "@flyde/nodes"');
  });

  it("updates references inside nested inline visual nodes", () => {
    const flow = `imports: {}
node:
  id: Parent
  instances:
    - id: inline-ins
      nodeId: InlineNode
      type: visual
      inputConfig: {}
      pos: { x: 0, y: 0 }
      source:
        type: inline
        data:
          id: InlineNode
          instances:
            - id: deep
              nodeId: Child
              type: visual
              inputConfig: {}
              pos: { x: 0, y: 0 }
              source:
                type: file
                data: ./Child.flyde
          connections: []
          inputs: {}
          outputs: {}
  connections: []
  inputs: {}
  outputs: {}
`;
    const updated = updateFlowFileReferences(
      flow,
      p("Parent.flyde"),
      p("Parent.flyde"),
      [{ oldPath: p("Child.flyde"), newPath: p("x", "Child.flyde") }]
    );
    assert.deepEqual(fileRefs(updated!), ["./x/Child.flyde"]);
  });

  it("updates relative keys of the legacy imports map", () => {
    const flow = `imports:
  ./Child.flyde:
    - Child
  "@flyde/stdlib":
    - InlineValue
node:
  id: Parent
  instances: []
  connections: []
  inputs: {}
  outputs: {}
`;
    const updated = updateFlowFileReferences(
      flow,
      p("Parent.flyde"),
      p("Parent.flyde"),
      [{ oldPath: p("Child.flyde"), newPath: p("lib", "Child.flyde") }]
    );
    const parsed = yaml.parse(updated!);
    assert.deepEqual(Object.keys(parsed.imports), [
      "./lib/Child.flyde",
      "@flyde/stdlib",
    ]);
  });

  it("preserves comments and the rest of the document", () => {
    const flow = `# my flow\n${flowWithFileRef(
      "./Child.flyde # the child"
    )}`;
    const updated = updateFlowFileReferences(
      flow,
      p("Parent.flyde"),
      p("Parent.flyde"),
      [{ oldPath: p("Child.flyde"), newPath: p("x", "Child.flyde") }]
    )!;
    assert.include(updated, "# my flow");
    assert.include(updated, "# the child");
    assert.deepEqual(
      { ...yaml.parse(updated), node: undefined },
      { ...yaml.parse(flow), node: undefined }
    );
  });
});

describe("updateFlowFileReferences end to end", () => {
  const fixtureDir = join(
    __dirname,
    "../../../vscode/test-fixtures/nested-flows"
  );
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "flyde-move-"));
    cpSync(fixtureDir, dir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const applyMoves = (flowPaths: string[], moves: FileMove[]) => {
    for (const flowPath of flowPaths) {
      const newFlowPath = getMovedPath(flowPath, moves);
      const updated = updateFlowFileReferences(
        readFileSync(flowPath, "utf8"),
        flowPath,
        newFlowPath,
        moves
      );
      if (updated !== undefined) {
        writeFileSync(flowPath, updated);
      }
    }
    for (const move of moves) {
      mkdirSync(dirname(move.newPath), { recursive: true });
      renameSync(move.oldPath, move.newPath);
    }
  };

  it("an imported flow can be moved to another folder (issue #112)", () => {
    const parent = join(dir, "ParentFlow.flyde");
    const child = join(dir, "ChildFlow.flyde");
    const movedChild = join(dir, "subflows", "ChildFlow.flyde");

    // without updating the references the import breaks
    mkdirSync(join(dir, "subflows"));
    renameSync(child, movedChild);
    const consoleError = console.error;
    console.error = () => {};
    try {
      assert.throws(() => resolveFlowByPath(parent), /ChildFlow\.flyde/);
    } finally {
      console.error = consoleError;
    }
    renameSync(movedChild, child);

    applyMoves([parent, child], [{ oldPath: child, newPath: movedChild }]);

    const resolved = resolveFlowByPath(parent);
    assert.exists(resolved);
    assert.deepEqual(fileRefs(readFileSync(parent, "utf8")), [
      "./subflows/ChildFlow.flyde",
    ]);
  });

  it("the importing flow can be moved to another folder", () => {
    const parent = join(dir, "ParentFlow.flyde");
    const child = join(dir, "ChildFlow.flyde");
    const movedParent = join(dir, "app", "main", "ParentFlow.flyde");

    applyMoves([parent, child], [{ oldPath: parent, newPath: movedParent }]);

    assert.exists(resolveFlowByPath(movedParent));
    assert.deepEqual(fileRefs(readFileSync(movedParent, "utf8")), [
      "../../ChildFlow.flyde",
    ]);
  });
});
