import * as yaml from "yaml";
import { dirname, isAbsolute, relative, resolve, sep } from "path";

/**
 * A file or directory that is moved / renamed from `oldPath` to `newPath`.
 * Both paths are absolute file system paths.
 */
export interface FileMove {
  oldPath: string;
  newPath: string;
}

/**
 * Returns where `path` ends up after applying the given moves.
 * Handles both moved files and files inside moved directories.
 */
export function getMovedPath(path: string, moves: FileMove[]): string {
  const absPath = resolve(path);
  for (const move of moves) {
    const from = resolve(move.oldPath);
    if (absPath === from) {
      return resolve(move.newPath);
    }
    if (absPath.startsWith(from.endsWith(sep) ? from : from + sep)) {
      return resolve(move.newPath, relative(from, absPath));
    }
  }
  return absPath;
}

const isRelativeReference = (ref: string) =>
  ref === "." ||
  ref === ".." ||
  ref.startsWith("./") ||
  ref.startsWith("../") ||
  ref.startsWith(".\\") ||
  ref.startsWith("..\\");

function toRelativeReference(fromDir: string, target: string): string {
  const rel = relative(fromDir, target).split(sep).join("/");
  return rel.startsWith("../") ? rel : `./${rel}`;
}

/**
 * Computes the new relative reference for `ref` (relative to the flow at `oldFlowPath`)
 * after the flow moved to `newFlowPath` and the given files were moved.
 * Returns undefined if the reference doesn't need to change.
 */
function updateReference(
  ref: string,
  oldFlowPath: string,
  newFlowPath: string,
  moves: FileMove[]
): string | undefined {
  if (isAbsolute(ref)) {
    return undefined;
  }
  const oldTarget = resolve(dirname(oldFlowPath), ref);
  const newTarget = getMovedPath(oldTarget, moves);

  if (
    oldTarget === newTarget &&
    resolve(dirname(oldFlowPath)) === resolve(dirname(newFlowPath))
  ) {
    return undefined;
  }

  const newRef = toRelativeReference(dirname(newFlowPath), newTarget);
  // keep the original spelling if it still points to the same file
  if (resolve(dirname(newFlowPath), ref) === newTarget) {
    return undefined;
  }
  return newRef;
}

/**
 * Updates the file references of a serialized `.flyde` flow after files were moved.
 *
 * It rewrites:
 * - `source: { type: file, data: <relative path> }` of every instance, including
 *   instances of nested inline visual nodes
 * - relative keys of the legacy top level `imports` map
 *
 * so that they keep pointing to the same files. This covers both imported files
 * that were moved and the flow itself being moved (pass its new path as `newFlowPath`).
 * Comments and formatting of the YAML document are preserved.
 *
 * @returns the updated flow contents, or undefined if nothing had to change
 */
export function updateFlowFileReferences(
  flowContents: string,
  oldFlowPath: string,
  newFlowPath: string,
  moves: FileMove[]
): string | undefined {
  const doc = yaml.parseDocument(flowContents);
  if (doc.errors.length > 0) {
    return undefined;
  }

  let changed = false;

  yaml.visit(doc, {
    Pair(_, pair) {
      if (!yaml.isScalar(pair.key) || pair.key.value !== "source") {
        return;
      }
      const source = pair.value;
      if (!yaml.isMap(source) || source.get("type") !== "file") {
        return;
      }
      const data = source.get("data");
      if (typeof data !== "string") {
        return;
      }
      const newRef = updateReference(data, oldFlowPath, newFlowPath, moves);
      if (newRef !== undefined) {
        source.set("data", newRef);
        changed = true;
      }
    },
  });

  const imports = doc.get("imports");
  if (yaml.isMap(imports)) {
    for (const pair of imports.items) {
      if (!yaml.isScalar(pair.key) || typeof pair.key.value !== "string") {
        continue;
      }
      const ref = pair.key.value;
      if (!isRelativeReference(ref)) {
        // package imports (e.g. @flyde/nodes) don't depend on file locations
        continue;
      }
      const newRef = updateReference(ref, oldFlowPath, newFlowPath, moves);
      if (newRef !== undefined) {
        pair.key.value = newRef;
        changed = true;
      }
    }
  }

  return changed ? doc.toString() : undefined;
}
