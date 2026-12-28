import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { deserializeFlow, serializeFlow } from "@flyde/loader/dist/server";
import {
  FileRenameEntry,
  hasAffectedLegacyImports,
  remapPathForRenames,
  updateFlowReferencesOnRename,
} from "../updateFlowImportsOnRename";

suite("updateFlowImportsOnRename", () => {
  test("updates dotted file source when referenced flow moves into subfolder", () => {
    const fixturePath = path.resolve(
      __dirname,
      "../../test-fixtures/nested-flows/ParentFlow.flyde"
    );
    const rawText = fs.readFileSync(fixturePath, "utf8");
    const flowPath = "/workspace/flows/ParentFlow.flyde";
    const flow = deserializeFlow(rawText, flowPath);

    const renames: FileRenameEntry[] = [
      {
        oldPath: "/workspace/flows/ChildFlow.flyde",
        newPath: "/workspace/flows/shared/ChildFlow.flyde",
      },
    ];

    const result = updateFlowReferencesOnRename(
      flow,
      flowPath,
      flowPath,
      renames,
      rawText
    );
    assert.strictEqual(result.changed, true);

    const serialized = serializeFlow(result.flow);
    const reparsed = deserializeFlow(serialized, flowPath);
    const ins = reparsed.node.instances[0] as any;
    assert.strictEqual(ins.source.type, "file");
    assert.strictEqual(ins.source.data, "./shared/ChildFlow.flyde");
    assert.strictEqual(ins.nodeId, "ChildFlow");
  });

  test("updates bare relative file source produced by scanImportableNodes", () => {
    const rawText = `imports: {}
node:
  id: RootFlow
  inputs: {}
  outputs: {}
  connections: []
  instances:
    - id: ins-code
      nodeId: Node
      type: code
      config: {}
      inputConfig: {}
      pos: { x: 0, y: 0 }
      source:
        type: file
        data: Node.flyde.js
    - id: ins-sub
      nodeId: SubFlow
      type: visual
      inputConfig: {}
      pos: { x: 10, y: 10 }
      source:
        type: file
        data: sub/SubFlow.flyde
`;
    const flowPath = "/workspace/src/flow.flyde";
    const flow = deserializeFlow(rawText, flowPath);

    const renames: FileRenameEntry[] = [
      {
        oldPath: "/workspace/src/Node.flyde.js",
        newPath: "/workspace/lib/Node.flyde.js",
      },
      {
        oldPath: "/workspace/src/sub",
        newPath: "/workspace/src/modules",
      },
    ];

    const result = updateFlowReferencesOnRename(
      flow,
      flowPath,
      flowPath,
      renames,
      rawText
    );
    assert.strictEqual(result.changed, true);

    const reparsed = deserializeFlow(serializeFlow(result.flow), flowPath);
    assert.strictEqual((reparsed.node.instances[0] as any).source.data, "../lib/Node.flyde.js");
    assert.strictEqual((reparsed.node.instances[1] as any).source.data, "modules/SubFlow.flyde");
  });

  test("updates file sources recursively inside inline visual sub-nodes", () => {
    const rawText = `imports: {}
node:
  id: OuterFlow
  inputs: {}
  outputs: {}
  connections: []
  instances:
    - id: inline-1
      nodeId: InlineNode
      type: visual
      inputConfig: {}
      pos: { x: 0, y: 0 }
      source:
        type: inline
        data:
          id: InlineNode
          inputs: {}
          outputs: {}
          connections: []
          instances:
            - id: inner-file
              nodeId: Helper
              type: code
              config: {}
              inputConfig: {}
              pos: { x: 0, y: 0 }
              source:
                type: file
                data: ./helpers/Helper.flyde.ts
            - id: inner-pkg
              nodeId: InlineValue
              type: code
              config: {}
              inputConfig: {}
              pos: { x: 0, y: 0 }
              source:
                type: package
                data: "@flyde/nodes"
`;
    const flowPath = "/workspace/flows/OuterFlow.flyde";
    const flow = deserializeFlow(rawText, flowPath);

    const renames: FileRenameEntry[] = [
      {
        oldPath: "/workspace/flows/helpers",
        newPath: "/workspace/common/helpers",
      },
    ];

    const result = updateFlowReferencesOnRename(
      flow,
      flowPath,
      flowPath,
      renames,
      rawText
    );
    assert.strictEqual(result.changed, true);

    const reparsed = deserializeFlow(serializeFlow(result.flow), flowPath);
    const inlineInstances = (reparsed.node.instances[0] as any).source.data
      .instances;
    assert.strictEqual(
      inlineInstances[0].source.data,
      "../common/helpers/Helper.flyde.ts"
    );
    assert.strictEqual(inlineInstances[1].source.data, "@flyde/nodes");
  });

  test("updates references when the .flyde file itself moves to another directory", () => {
    const fixturePath = path.resolve(
      __dirname,
      "../../test-fixtures/nested-flows/ParentFlow.flyde"
    );
    const rawText = fs.readFileSync(fixturePath, "utf8");
    const oldFlowPath = "/workspace/flows/ParentFlow.flyde";
    const newFlowPath = "/workspace/flows/nested/deep/ParentFlow.flyde";
    const flow = deserializeFlow(rawText, newFlowPath);

    const renames: FileRenameEntry[] = [
      {
        oldPath: oldFlowPath,
        newPath: newFlowPath,
      },
    ];

    const result = updateFlowReferencesOnRename(
      flow,
      oldFlowPath,
      newFlowPath,
      renames,
      rawText
    );
    assert.strictEqual(result.changed, true);
    assert.strictEqual(
      (result.flow.node.instances[0] as any).source.data,
      "../../ChildFlow.flyde"
    );
  });

  test("migrates and remaps pre-PR198 legacy imports for both .flyde and .ts targets", () => {
    const legacyYaml = `imports:
  ./Child.flyde:
    - Child
  ./custom.ts:
    - CustomNode
  "@flyde/nodes":
    - InlineValue
node:
  id: LegacyFlow
  inputs: {}
  outputs: {}
  connections: []
  instances:
    - id: ins-1
      nodeId: Child
      inputConfig: {}
      pos: { x: 0, y: 0 }
    - id: ins-2
      nodeId: CustomNode
      inputConfig: {}
      pos: { x: 10, y: 10 }
    - id: ins-3
      nodeId: InlineValue
      inputConfig: {}
      pos: { x: 20, y: 20 }
`;
    const flowPath = "/workspace/flows/LegacyFlow.flyde";
    const renames: FileRenameEntry[] = [
      {
        oldPath: "/workspace/flows/Child.flyde",
        newPath: "/workspace/flows/sub/Child.flyde",
      },
      {
        oldPath: "/workspace/flows/custom.ts",
        newPath: "/workspace/lib/custom.ts",
      },
    ];

    assert.strictEqual(
      hasAffectedLegacyImports(legacyYaml, flowPath, flowPath, renames),
      true
    );

    const flow = deserializeFlow(legacyYaml, flowPath);
    const result = updateFlowReferencesOnRename(
      flow,
      flowPath,
      flowPath,
      renames,
      legacyYaml
    );
    assert.strictEqual(result.changed, true);

    const reparsed = deserializeFlow(serializeFlow(result.flow), flowPath);
    const childIns = reparsed.node.instances.find((i) => i.id === "ins-1") as any;
    const customIns = reparsed.node.instances.find((i) => i.id === "ins-2") as any;
    const pkgIns = reparsed.node.instances.find((i) => i.id === "ins-3") as any;

    assert.strictEqual(childIns.source.type, "file");
    assert.strictEqual(childIns.source.data, "./sub/Child.flyde");
    assert.strictEqual(customIns.source.data, "../lib/custom.ts");
    assert.strictEqual(pkgIns.source.type, "package");
    assert.strictEqual(pkgIns.source.data, "@flyde/nodes");
  });

  test("avoids prefix collisions on sibling folders and handles Windows paths", () => {
    const renames: FileRenameEntry[] = [
      {
        oldPath: "C:\\repo\\src\\utils",
        newPath: "C:\\repo\\src\\core\\utils",
      },
    ];

    assert.strictEqual(
      remapPathForRenames("C:\\repo\\src\\utils\\math.flyde.ts", renames),
      "C:/repo/src/core/utils/math.flyde.ts"
    );
    assert.strictEqual(
      remapPathForRenames("C:\\repo\\src\\utils2\\math.flyde.ts", renames),
      null
    );
  });

  test("updates file source when referenced flow is renamed in place without altering nodeId", () => {
    const fixturePath = path.resolve(
      __dirname,
      "../../test-fixtures/nested-flows/ParentFlow.flyde"
    );
    const rawText = fs.readFileSync(fixturePath, "utf8");
    const flowPath = "/workspace/flows/ParentFlow.flyde";
    const flow = deserializeFlow(rawText, flowPath);

    const result = updateFlowReferencesOnRename(
      flow,
      flowPath,
      flowPath,
      [
        {
          oldPath: "/workspace/flows/ChildFlow.flyde",
          newPath: "/workspace/flows/RenamedChild.flyde",
        },
      ],
      rawText
    );
    assert.strictEqual(result.changed, true);
    const reparsed = deserializeFlow(serializeFlow(result.flow), flowPath);
    const ins = reparsed.node.instances[0] as any;
    assert.strictEqual(ins.source.data, "./RenamedChild.flyde");
    assert.strictEqual(ins.nodeId, "ChildFlow");
  });

  test("returns changed false when renamed files are unrelated", () => {
    const fixturePath = path.resolve(
      __dirname,
      "../../test-fixtures/nested-flows/ParentFlow.flyde"
    );
    const rawText = fs.readFileSync(fixturePath, "utf8");
    const flowPath = "/workspace/flows/ParentFlow.flyde";
    const flow = deserializeFlow(rawText, flowPath);

    const result = updateFlowReferencesOnRename(
      flow,
      flowPath,
      flowPath,
      [
        {
          oldPath: "/workspace/flows/Other.flyde",
          newPath: "/workspace/flows/archive/Other.flyde",
        },
      ],
      rawText
    );
    assert.strictEqual(result.changed, false);
  });
});
