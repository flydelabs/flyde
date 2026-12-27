import type * as vscode from "vscode";
import { Move, relocateImports } from "./relocateImports";

type Editor = Pick<
  typeof vscode,
  "workspace" | "WorkspaceEdit" | "Range" | "FileType"
>;

export async function planRename(
  api: Editor,
  event: vscode.FileWillRenameEvent
): Promise<vscode.WorkspaceEdit> {
  const { workspace } = api;
  const { token } = event;
  const moves: Move[] = [];
  for (const { oldUri, newUri } of event.files) {
    if (oldUri.scheme !== "file" || newUri.scheme !== "file") {
      continue;
    }
    if (!/\.(flyde|ts|js)$/i.test(oldUri.fsPath)) {
      try {
        const stat = await workspace.fs.stat(oldUri);
        if (!(stat.type & api.FileType.Directory)) {
          continue;
        }
      } catch {
        continue;
      }
    }
    moves.push({ from: oldUri.fsPath, to: newUri.fsPath });
  }

  const edit = new api.WorkspaceEdit();
  if (!moves.length || token.isCancellationRequested) {
    return edit;
  }
  const files = await workspace.findFiles(
    "**/*.flyde",
    "**/{.git,node_modules}/**",
    undefined,
    token
  );

  // Only open documents which actually need an edit. Open buffers, including
  // dirty ones, always take precedence over the contents on disk.
  const pending = files.values();
  const documents: vscode.TextDocument[] = [];
  async function scan() {
    for (const uri of pending) {
      if (token.isCancellationRequested) {
        return;
      }
      if (uri.scheme !== "file") {
        continue;
      }
      const open = workspace.textDocuments.find(
        (d) => d.uri.toString() === uri.toString()
      );
      if (open) {
        documents.push(open);
        continue;
      }
      try {
        const text = Buffer.from(await workspace.fs.readFile(uri)).toString(
          "utf8"
        );
        if (relocateImports(text, uri.fsPath, moves).length) {
          documents.push(await workspace.openTextDocument(uri));
        }
      } catch {
        // A single unreadable or disappearing file shouldn't block the others.
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, scan));

  // Use the latest text and ranges on the original URI. VS Code applies the
  // returned edits before performing the rename, in the same undo operation.
  for (const doc of documents) {
    if (token.isCancellationRequested) {
      return new api.WorkspaceEdit();
    }
    if (doc.isClosed) {
      continue;
    }
    for (const { start, end, text } of relocateImports(
      doc.getText(),
      doc.uri.fsPath,
      moves
    )) {
      edit.replace(
        doc.uri,
        new api.Range(doc.positionAt(start), doc.positionAt(end)),
        text
      );
    }
  }
  return edit;
}
