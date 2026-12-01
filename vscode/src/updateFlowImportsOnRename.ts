import * as vscode from "vscode";
import { flowImportEdits } from "./flowImportEdits";

export async function updateFlowImportsOnRename(event: vscode.FileWillRenameEvent) {
  const moves = event.files
    .filter(({ oldUri, newUri }) => oldUri.scheme === "file" && newUri.scheme === "file")
    .map(({ oldUri, newUri }) => ({ from: oldUri.fsPath, to: newUri.fsPath }));
  if (!moves.length) return;

  const files = await vscode.workspace.findFiles("**/*.flyde", "**/{node_modules,.git}/**", undefined, event.token);
  const edit = new vscode.WorkspaceEdit();
  for (const uri of files) {
    if (event.token.isCancellationRequested) return;
    if (uri.scheme !== "file") continue;
    // openTextDocument includes unsaved edits. VS Code applies these changes
    // to the old URIs as part of the same undoable rename operation.
    const doc = await vscode.workspace.openTextDocument(uri);
    for (const change of flowImportEdits(doc.getText(), uri.fsPath, moves)) {
      edit.replace(uri, new vscode.Range(doc.positionAt(change.start), doc.positionAt(change.end)), change.text);
    }
  }
  return edit;
}
