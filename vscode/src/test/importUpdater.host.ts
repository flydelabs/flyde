import * as vscode from "vscode";
import * as assert from "assert";
import * as path from "path";
import * as fs from "fs/promises";
import { parse } from "yaml";
import { registerImportUpdater } from "../importUpdater";

// May run in an isolated extension host without activating the full Flyde app.
export async function run(): Promise<void> {
  const root = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, `rename-${Date.now()}`);
  const subscriptions: vscode.Disposable[] = [];
  if (process.env.FLYDE_FULL_ACTIVATION === "1") {
    const extension = vscode.extensions.getExtension("flyde.flyde-vscode");
    assert.ok(extension, "Flyde development extension must be present");
    await extension.activate();
    assert.ok(extension.isActive);
    console.log("PASS: full Flyde extension activated");
  } else {
    registerImportUpdater({ subscriptions } as vscode.ExtensionContext);
  }
  const uri = (name: string) => vscode.Uri.file(path.join(root, name));
  const text = (reference: string) => `# original\nnode:\n  instances:\n    - source:\n        type: file\n        data: ${reference}\n`;
  const pause = () => process.env.FLYDE_DEMO === "1"
    ? new Promise(resolve => setTimeout(resolve, 12000)) : Promise.resolve();
  try {
    await fs.mkdir(path.join(root, "lib"), { recursive: true });
    await fs.writeFile(uri("child.flyde").fsPath, "node: {}\n");
    await fs.writeFile(uri("main.flyde").fsPath, text("./child.flyde"));
    await fs.writeFile(uri("legacy.flyde").fsPath, 'imports:\n  "@flyde/nodes": []\n  child.flyde: [Child]\nnode: {}\n');
    const legacy = await vscode.workspace.openTextDocument(uri("legacy.flyde"));
    const document = await vscode.workspace.openTextDocument(uri("main.flyde"));
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit(builder => builder.insert(new vscode.Position(0, 0), "# unsaved edit\n"));
    assert.ok(document.isDirty);
    if (process.env.FLYDE_TRACE === "1") console.log("FLYDE_TRACE " + JSON.stringify({ stage: "Before rename (unsaved edit)", modern: document.getText(), legacy: legacy.getText() }));
    await pause();
    const rename = new vscode.WorkspaceEdit();
    rename.renameFile(uri("child.flyde"), uri("lib/child.flyde"));
    assert.ok(await vscode.workspace.applyEdit(rename));
    assert.match(document.getText(), /data: .\/lib\/child.flyde/);
    assert.deepStrictEqual(parse(legacy.getText()).imports, { "@flyde/nodes": [], "./lib/child.flyde": ["Child"] });
    assert.match(document.getText(), /# unsaved edit/);
    assert.ok(document.isDirty, "rename must not silently save the referring flow");
    assert.match(await fs.readFile(uri("main.flyde").fsPath, "utf8"), /data: .\/child.flyde/);
    console.log("PASS: real rename event preserves unsaved document content and does not overwrite disk");
    if (process.env.FLYDE_TRACE === "1") console.log("FLYDE_TRACE " + JSON.stringify({ stage: "After file rename into lib", modern: document.getText(), legacy: legacy.getText() }));
    await pause();

    const folderRename = new vscode.WorkspaceEdit();
    folderRename.renameFile(uri("lib"), uri("moved"));
    assert.ok(await vscode.workspace.applyEdit(folderRename));
    assert.match(document.getText(), /data: .\/moved\/child.flyde/);
    assert.deepStrictEqual(parse(legacy.getText()).imports, { "@flyde/nodes": [], "./moved/child.flyde": ["Child"] });
    console.log("PASS: real directory rename updates referring document");
    if (process.env.FLYDE_TRACE === "1") console.log("FLYDE_TRACE " + JSON.stringify({ stage: "After directory rename lib to moved", modern: document.getText(), legacy: legacy.getText() }));
    await pause();
    await vscode.commands.executeCommand("undo");
    assert.match(document.getText(), /data: .\/lib\/child.flyde/);
    assert.deepStrictEqual(parse(legacy.getText()).imports, { "@flyde/nodes": [], "./lib/child.flyde": ["Child"] });
    await fs.stat(uri("lib/child.flyde").fsPath);
    assert.match(document.getText(), /# unsaved edit/);
    console.log("PASS: undo restores directory and import without losing unsaved content");
    console.log("PASS: legacy imports follow file/directory renames and undo; package bindings unchanged");
    if (process.env.FLYDE_TRACE === "1") console.log("FLYDE_TRACE " + JSON.stringify({ stage: "After undo: lib restored, unsaved edit retained", modern: document.getText(), legacy: legacy.getText() }));
    await pause();

    await fs.mkdir(uri(".shared").fsPath);
    const hide = new vscode.WorkspaceEdit();
    hide.renameFile(uri("lib/child.flyde"), uri(".shared/child.flyde"));
    assert.ok(await vscode.workspace.applyEdit(hide));
    const reference = parse(document.getText()).node.instances[0].source.data;
    assert.strictEqual(reference, "./.shared/child.flyde");
    const child = await vscode.workspace.openTextDocument(uri(reference));
    assert.strictEqual(child.getText(), "node: {}\n");
    assert.deepStrictEqual(parse(legacy.getText()).imports, { "@flyde/nodes": [], [reference]: ["Child"] });
    console.log("PASS: both formats resolve the moved child in a dotted directory");
  } finally {
    subscriptions.forEach(item => item.dispose());
  }
}
