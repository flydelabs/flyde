import * as path from "path";
import { isMap, isSeq, isScalar, parseDocument } from "yaml";

export interface PathMove { oldPath: string; newPath: string }

// Each target is resolved in the original namespace, then mapped once. This
// matters for swaps and for a directory and its child moving in one operation.
export function movedPath(file: string, moves: readonly PathMove[]): string {
  const candidates = moves.filter(move => {
    const relative = path.relative(move.oldPath, file);
    return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
  }).sort((a, b) => b.oldPath.length - a.oldPath.length);
  const match = candidates[0];
  return match ? path.join(match.newPath, path.relative(match.oldPath, file)) : file;
}

export function rewriteImportPaths(text: string, file: string, moves: readonly PathMove[]): string {
  const document = parseDocument(text);
  if (document.errors.length || !isMap(document.contents)) return text;
  const newFile = movedPath(file, moves);
  let changed = false;
  const rewrite = (original: string): string => {
    const target = path.resolve(path.dirname(file), original);
    const newTarget = movedPath(target, moves);
    if (newFile === file && newTarget === target) return original;
    let relative = path.relative(path.dirname(newFile), newTarget);
    if (path.isAbsolute(relative)) return original;
    relative = relative.split(path.sep).join("/");
    if (!relative.startsWith("./") && !relative.startsWith("../")) relative = "./" + relative;
    return relative;
  };
  const imports = document.get("imports", true);
  if (isMap(imports)) {
    for (const entry of imports.items) {
      if (!isScalar(entry.key) || typeof entry.key.value !== "string") continue;
      const original = entry.key.value;
      // Match the loader migration's file imports, not package specifiers.
      if (!/\.flyde(?:\.ts|\.js)?$/.test(original)) continue;
      const updated = rewrite(original);
      if (updated !== original) {
        entry.key.value = updated;
        changed = true;
      }
    }
  }
  const visitNode = (node: unknown): void => {
    if (!isMap(node)) return;
    const instances = node.get("instances", true);
    if (!isSeq(instances)) return;
    for (const instance of instances.items) {
      if (!isMap(instance)) continue;
      const source = instance.get("source", true);
      if (!isMap(source)) continue;
      if (source.get("type") === "inline") visitNode(source.get("data", true));
      const original = source.get("data");
      if (source.get("type") !== "file" || typeof original !== "string") continue;
      const relative = rewrite(original);
      if (relative !== original) {
        source.set("data", relative);
        changed = true;
      }
    }
  };
  visitNode(document.get("node", true));
  return changed ? document.toString({ lineWidth: 0 }) : text;
}
