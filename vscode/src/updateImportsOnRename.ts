import * as vscode from "vscode";
import {
  FileMove,
  getMovedPath,
  updateFlowFileReferences,
} from "@flyde/loader";

const CONFIG_KEY = "flyde.updateImportsOnFileMove";

/**
 * Computes a WorkspaceEdit that rewrites the file references of all `.flyde` flows
 * in the workspace so they keep working after the given files/folders are moved.
 * The edit targets the files at their current (pre-move) location, which is what
 * `onWillRenameFiles` expects.
 */
export async function computeImportUpdatesForMoves(
  moves: FileMove[],
  token?: vscode.CancellationToken,
  pathsToSave?: Set<string>
): Promise<vscode.WorkspaceEdit> {
  const edit = new vscode.WorkspaceEdit();
  const flowUris = await vscode.workspace.findFiles(
    "**/*.flyde",
    "**/node_modules/**",
    undefined,
    token
  );

  for (const uri of flowUris) {
    if (token?.isCancellationRequested) {
      break;
    }
    try {
      // use the open document if there is one, so unsaved changes are kept
      const document = await vscode.workspace.openTextDocument(uri);
      const contents = document.getText();
      const newPath = getMovedPath(uri.fsPath, moves);
      const updated = updateFlowFileReferences(
        contents,
        uri.fsPath,
        newPath,
        moves
      );
      if (updated !== undefined) {
        // flows that had no unsaved changes are saved once the move is done,
        // so the updated imports are on disk (where the flow loader reads them)
        if (!document.isDirty) {
          pathsToSave?.add(newPath);
        }
        edit.replace(
          uri,
          new vscode.Range(
            document.positionAt(0),
            document.positionAt(contents.length)
          ),
          updated
        );
      }
    } catch (e) {
      // never block a rename because of a flow we can't parse
      console.error(`Flyde: could not update imports in ${uri.fsPath}`, e);
    }
  }

  return edit;
}

/**
 * Keeps imports in `.flyde` files working when files or folders are moved or renamed
 * in VS Code (see https://github.com/flydelabs/flyde/issues/112).
 */
export function registerUpdateImportsOnRename(
  context: vscode.ExtensionContext
) {
  const pathsToSave = new Set<string>();

  context.subscriptions.push(
    vscode.workspace.onDidRenameFiles(async () => {
      const paths = [...pathsToSave];
      pathsToSave.clear();
      for (const path of paths) {
        const document = vscode.workspace.textDocuments.find(
          (doc) => doc.uri.fsPath === path
        );
        if (document?.isDirty) {
          await document.save();
        }
      }
    })
  );

  context.subscriptions.push(
    vscode.workspace.onWillRenameFiles((event) => {
      if (!vscode.workspace.getConfiguration().get<boolean>(CONFIG_KEY, true)) {
        return;
      }

      const moves: FileMove[] = event.files
        .filter(
          ({ oldUri, newUri }) =>
            oldUri.scheme === "file" && newUri.scheme === "file"
        )
        .map(({ oldUri, newUri }) => ({
          oldPath: oldUri.fsPath,
          newPath: newUri.fsPath,
        }));

      if (moves.length === 0) {
        return;
      }

      event.waitUntil(
        computeImportUpdatesForMoves(moves, event.token, pathsToSave)
      );
    })
  );
}
