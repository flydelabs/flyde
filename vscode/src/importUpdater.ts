import * as vscode from "vscode";
import { rewriteImportPaths } from "./importPaths";

export function registerImportUpdater(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.workspace.onWillRenameFiles(event => {
    event.waitUntil((async () => {
      const edit = new vscode.WorkspaceEdit();
      const files = await vscode.workspace.findFiles("**/*.flyde", "**/node_modules/**");
      const uris = new Map(files.map(uri => [uri.toString(), uri]));
      // Include unsaved flows not yet visible to workspace.findFiles.
      for (const document of vscode.workspace.textDocuments) {
        if (document.uri.scheme === "file" && document.uri.path.endsWith(".flyde")) {
          uris.set(document.uri.toString(), document.uri);
        }
      }
      const moves = event.files.filter(move => move.oldUri.scheme === "file" && move.newUri.scheme === "file")
        .map(move => ({ oldPath: move.oldUri.fsPath, newPath: move.newUri.fsPath }));
      for (const uri of uris.values()) {
        try {
          const document = await vscode.workspace.openTextDocument(uri);
          const original = document.getText();
          const updated = rewriteImportPaths(original, uri.fsPath, moves);
          if (updated !== original) {
            edit.replace(uri, new vscode.Range(document.positionAt(0), document.positionAt(original.length)), updated);
          }
        } catch (error) {
          // Abort the edit set instead of silently leaving half the imports stale.
          throw new Error(`Cannot update Flyde imports in ${uri.fsPath}: ${String(error)}`);
        }
      }
      return edit;
    })());
  }));
}
