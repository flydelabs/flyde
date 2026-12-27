import * as assert from "assert";
import * as path from "path";
import type * as vscode from "vscode";
import { Move, relocateImports } from "../relocateImports";
import { planRename } from "../renameFiles";

const owner = "/flows/main.flyde";
const moving = [{ from: "/flows/a.flyde.ts", to: "/nodes/a.flyde.ts" }];

function flow(data: string) {
  return (
    "node: { instances: [{ source: { type: file, data: " + data + " } }] }"
  );
}

function apply(
  text: string,
  moves: Move[] = moving,
  file = owner,
  paths = path.posix
) {
  return relocateImports(text, file, moves, paths).reduce(
    (result, { start, end, text }) =>
      result.slice(0, start) + text + result.slice(end),
    text
  );
}

suite("Relocate flow imports", () => {
  test("moves the imported code file without touching comments, config or packages", () => {
    const before = [
      "node:",
      "  instances:",
      "    - source: {type: file, data: 'a.flyde.ts'} # a.flyde.ts",
      "      config: {source: {type: file, data: a.flyde.ts}}",
      "    - source: {type: package, data: a.flyde.ts}",
      "    - source: {type: file, data: ./a.flyde.ts}",
      "",
    ].join("\r\n");
    assert.strictEqual(
      apply(before),
      before
        .replace("'a.flyde.ts'", "'../nodes/a.flyde.ts'")
        .replace("./a.flyde.ts", "../nodes/a.flyde.ts")
    );
  });

  test("rebases imports of a moved owner even when targets stay put", () => {
    assert.strictEqual(
      apply(flow('"lib/a.js"'), [{ from: owner, to: "/ui/index.flyde" }]),
      flow('"../flows/lib/a.js"')
    );
  });

  test("uses final locations in one batch without chaining mappings", () => {
    const moves = [
      { from: "/flows", to: "/new/outer" },
      { from: "/flows/lib", to: "/new/shared" },
      { from: "/new/shared", to: "/should-not-be-used" },
    ];
    assert.strictEqual(
      apply(flow("lib/Child.flyde"), moves),
      flow("../shared/Child.flyde")
    );
    assert.strictEqual(
      apply(flow("lib/Child.flyde"), moves.reverse()),
      flow("../shared/Child.flyde")
    );
  });

  test("leaves co-moved files and sibling prefix matches unchanged", () => {
    const moves = [{ from: "/flows", to: "/other" }];
    assert.deepStrictEqual(
      relocateImports(flow("Child.flyde"), owner, moves),
      []
    );
    assert.deepStrictEqual(
      relocateImports(flow("../flows2/a.flyde"), "/ui/main.flyde", moves),
      []
    );
  });

  test("handles inline flows, legacy import keys and a legacy inline node", () => {
    const before = [
      'imports: {"./a.flyde.ts": [A], "@scope/a": [B]}',
      "node:",
      "  instances:",
      "    - source:",
      "        type: inline",
      "        data:",
      "          instances: [{source: {type: file, data: ./a.flyde.ts}}]",
      "    - node:",
      "        instances: [{source: {type: file, data: ./a.flyde.ts}}]",
    ].join("\n");
    assert.strictEqual(
      apply(before),
      before.split("./a.flyde.ts").join("../nodes/a.flyde.ts")
    );
  });

  test("quotes YAML-sensitive destinations and escapes single quotes", () => {
    const moves = [
      { from: "/flows/a.flyde.ts", to: "/flows/A #1/O'Brien.flyde.ts" },
    ];
    assert.strictEqual(
      apply(flow("a.flyde.ts"), moves),
      flow('"./A #1/O\'Brien.flyde.ts"')
    );
    assert.strictEqual(
      apply(flow("'a.flyde.ts'"), moves),
      flow("'./A #1/O''Brien.flyde.ts'")
    );
  });

  test("skips invalid YAML and duplicate legacy key collisions", () => {
    const duplicate = "imports: {a.flyde.ts: [A], ../nodes/a.flyde.ts: [B]}";
    assert.deepStrictEqual(relocateImports(duplicate, owner, moving), []);
    assert.deepStrictEqual(
      relocateImports(flow("a.flyde.ts") + "\nbad: [", owner, moving),
      []
    );
  });

  test("does not relativize absolute paths or URLs on importer moves", () => {
    const moves = [{ from: owner, to: "/ui/main.flyde" }];
    for (const spec of [
      "/flows/a.flyde.ts",
      "https://example.com/a.flyde",
      "C:/a.flyde",
    ]) {
      assert.strictEqual(apply(flow(spec), moves), flow(spec));
    }
  });

  test("normalizes Windows separators and skips cross-volume targets", () => {
    const file = "C:\\flows\\main.flyde";
    const from = "C:\\flows\\a.flyde.ts";
    assert.strictEqual(
      apply(
        flow("./a.flyde.ts"),
        [{ from, to: "C:\\lib\\b.ts" }],
        file,
        path.win32
      ),
      flow("../lib/b.ts")
    );
    assert.strictEqual(
      apply(flow("./a.flyde.ts"), [{ from, to: "D:\\b.ts" }], file, path.win32),
      flow("./a.flyde.ts")
    );
  });
});

suite("VS Code file rename event", () => {
  const uri = (fsPath: string) => ({
    fsPath,
    scheme: "file",
    toString: () => fsPath,
  });
  const doc = (name: string, text: string) => ({
    uri: uri(name),
    getText: () => text,
    positionAt: (offset: number) => offset,
  });
  class Edit {
    changes: unknown[] = [];
    replace(file: vscode.Uri, range: vscode.Range, text: string) {
      this.changes.push([file.fsPath, range.start, range.end, text]);
    }
  }
  class Range {
    constructor(
      readonly start: number,
      readonly end: number
    ) {}
  }

  function fixture(from = moving[0].from, to = moving[0].to) {
    const dirty = "# dirty buffer\n" + flow("a.flyde.ts");
    const opened: string[] = [];
    const token = { isCancellationRequested: false };
    const workspace = {
      textDocuments: [doc(owner, dirty)],
      fs: {
        stat: async () => ({ type: 2 }),
        readFile: async (file: vscode.Uri) => {
          if (file.fsPath === "/gone.flyde") {
            throw new Error("File disappeared");
          }
          return Buffer.from(
            file.fsPath === "/flows/other.flyde"
              ? flow("a.flyde.ts")
              : flow("skip.js")
          );
        },
      },
      findFiles: async () =>
        [owner, "/gone.flyde", "/flows/other.flyde", "/unchanged.flyde"].map(
          uri
        ),
      openTextDocument: async (file: vscode.Uri) => {
        opened.push(file.fsPath);
        return doc(file.fsPath, flow("a.flyde.ts"));
      },
    };
    // Mirror the names of the VS Code API in the test double.
    /* eslint-disable @typescript-eslint/naming-convention */
    const api = {
      workspace,
      WorkspaceEdit: Edit,
      Range,
      FileType: { Directory: 2 },
    };
    /* eslint-enable @typescript-eslint/naming-convention */
    const event = { token, files: [{ oldUri: uri(from), newUri: uri(to) }] };
    async function run() {
      const edit = await planRename(
        api as unknown as Parameters<typeof planRename>[0],
        event as unknown as vscode.FileWillRenameEvent
      );
      return (edit as unknown as Edit).changes;
    }
    return { dirty, opened, token, workspace, run };
  }

  test("uses dirty offsets, opens only changed closed files and skips unreadable paths", async () => {
    const { dirty, opened, run } = fixture(
      "/flows/a.flyde.ts",
      "/lib/a.flyde.ts"
    );
    const start = dirty.indexOf("a.flyde.ts");
    const other = flow("a.flyde.ts").indexOf("a.flyde.ts");
    assert.deepStrictEqual(await run(), [
      [owner, start, start + 10, "../lib/a.flyde.ts"],
      ["/flows/other.flyde", other, other + 10, "../lib/a.flyde.ts"],
    ]);
    assert.deepStrictEqual(opened, ["/flows/other.flyde"]);
  });

  test("returns an empty edit if a folder move is cancelled while scanning", async () => {
    const { token, workspace, run } = fixture("/flows", "/other");
    workspace.findFiles = async () => {
      token.isCancellationRequested = true;
      return [uri(owner)];
    };
    assert.deepStrictEqual(await run(), []);
  });

  test("does not scan for unrelated files", async () => {
    const { workspace, run } = fixture("/assets/logo.png", "/logo.png");
    workspace.fs.stat = async () => ({ type: 1 });
    workspace.findFiles = async () =>
      assert.fail("should not search the workspace");
    assert.deepStrictEqual(await run(), []);
  });
});
