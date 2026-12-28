import * as vscode from "vscode";
import * as path from "path";
import { deserializeFlow, serializeFlow } from "@flyde/loader/dist/server";
import {
  FileRenameEntry,
  remapPathForRenames,
  toPosixPath,
  updateFlowReferencesOnRename,
} from "./updateFlowImportsOnRename";

async function updateWorkspaceFlowImportsOnRename(
  files: ReadonlyArray<{ readonly oldUri: vscode.Uri; readonly newUri: vscode.Uri }>,
  outputChannel?: vscode.OutputChannel
): Promise<number> {
  if (!files || files.length === 0) {
    return 0;
  }

  const renames: FileRenameEntry[] = files.map((f) => ({
    oldPath: f.oldUri.fsPath,
    newPath: f.newUri.fsPath,
  }));

  const inverseRenames: FileRenameEntry[] = renames.map((r) => ({
    oldPath: r.newPath,
    newPath: r.oldPath,
  }));

  const flydeUris = await vscode.workspace.findFiles(
    "**/*.flyde",
    "**/node_modules/**"
  );

  let updatedCount = 0;

  for (const flowUri of flydeUris) {
    try {
      const flowNewPath = flowUri.fsPath;
      const flowOldPath =
        remapPathForRenames(flowNewPath, inverseRenames) ?? flowNewPath;

      const openDoc = vscode.workspace.textDocuments.find(
        (doc) =>
          doc.uri.toString() === flowUri.toString() ||
          doc.uri.fsPath === flowUri.fsPath
      );

      const rawText = openDoc
        ? openDoc.getText()
        : Buffer.from(await vscode.workspace.fs.readFile(flowUri)).toString(
            "utf8"
          );

      const flow = deserializeFlow(rawText, flowNewPath);
      const { changed, flow: updatedFlow } = updateFlowReferencesOnRename(
        flow,
        flowOldPath,
        flowNewPath,
        renames,
        rawText
      );

      if (!changed) {
        continue;
      }

      const serialized = serializeFlow(updatedFlow);

      if (openDoc) {
        const wasDirty = openDoc.isDirty;
        const edit = new vscode.WorkspaceEdit();
        const fullRange = new vscode.Range(
          openDoc.positionAt(0),
          openDoc.positionAt(rawText.length)
        );
        edit.replace(openDoc.uri, fullRange, serialized);
        const applied = await vscode.workspace.applyEdit(edit);
        if (!applied) {
          continue;
        }
        if (!wasDirty) {
          await openDoc.save();
        }
      } else {
        await vscode.workspace.fs.writeFile(
          flowUri,
          Buffer.from(serialized, "utf8")
        );
      }

      updatedCount += 1;
      outputChannel?.appendLine(
        `Updated Flyde imports in ${toPosixPath(path.basename(flowNewPath))}`
      );
    } catch (err) {
      outputChannel?.appendLine(
        `Skipped updating Flyde imports for ${flowUri.fsPath}: ${err}`
      );
    }
  }

  return updatedCount;
}

export function registerFlowImportRenameHandler(
  outputChannel?: vscode.OutputChannel
): vscode.Disposable {
  return vscode.workspace.onDidRenameFiles(async (event) => {
    await updateWorkspaceFlowImportsOnRename(event.files, outputChannel);
  });
}
