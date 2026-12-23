import * as vscode from "vscode";
import { importEdits } from "./importEdits";

const { workspace } = vscode;

export function registerImportUpdates() {
  return workspace.onWillRenameFiles(event => {
    event.waitUntil(updateImports(event));
  });
}

async function updateImports(event: vscode.FileWillRenameEvent) {
  const files = event.files.filter(({ oldUri, newUri }) =>
    oldUri.scheme === "file" && newUri.scheme === "file" &&
    !oldUri.authority && !newUri.authority && workspace.getWorkspaceFolder(oldUri)
  );
  if (!files.length) { return; }
  const moves = files.map(({ oldUri, newUri }) => ({ from: oldUri.path, to: newUri.path }));
  const relevant = await Promise.all(files.map(async ({ oldUri }) => {
    if (/\.(flyde|[jt]sx?)$/i.test(oldUri.path)) { return true; }
    try {
      return !!((await workspace.fs.stat(oldUri)).type & vscode.FileType.Directory);
    } catch {
      return false;
    }
  }));
  if (!relevant.some(Boolean) || event.token.isCancellationRequested) { return; }

  const paths = await workspace.findFiles("**/*.flyde", "**/{node_modules,.git}/**",
    undefined, event.token);
  const result = new vscode.WorkspaceEdit();
  const versions = new Map<vscode.TextDocument, number>();
  const skipped: string[] = [];
  for (const uri of paths) {
    if (event.token.isCancellationRequested) { return; }
    if (uri.scheme !== "file" || uri.authority) { continue; }
    try {
      // Avoid opening every flow in the workspace. Calculate offsets against
      // the actual editor text (including unsaved changes and file encoding).
      const open = workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
      if (!open) {
        const bytes = await workspace.fs.readFile(uri);
        if (!importEdits(Buffer.from(bytes).toString("utf8"), uri.path, moves).length) {
          continue;
        }
      }
      const doc = open || await workspace.openTextDocument(uri);
      for (const edit of importEdits(doc.getText(), uri.path, moves)) {
        versions.set(doc, doc.version);
        result.replace(uri, new vscode.Range(doc.positionAt(edit.start),
          doc.positionAt(edit.end)), edit.text);
      }
    } catch {
      skipped.push(workspace.asRelativePath(uri));
    }
  }
  if (event.token.isCancellationRequested) { return; }
  for (const [doc, version] of versions) {
    if (doc.isClosed || doc.version !== version) {
      void vscode.window.showWarningMessage("Flow changed during rename. Check Flyde imports.");
      return;
    }
  }
  if (skipped.length) {
    void vscode.window.showWarningMessage(
      "Flyde could not safely update imports in " + skipped.join(", ")
    );
  }
  return result.size ? result : undefined;
}
