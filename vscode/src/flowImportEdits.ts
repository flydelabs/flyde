import * as path from "path";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

export interface FileMove {
  from: string;
  to: string;
}

interface ImportEdit {
  start: number;
  end: number;
  text: string;
}

// Use the most specific move if the editor reports a directory and a child.
function movedPath(original: string, moves: readonly FileMove[]): string {
  let result = original;
  let longest = -1;
  for (const move of moves) {
    const suffix = path.relative(move.from, original);
    if (suffix === ".." || suffix.startsWith(".." + path.sep) || path.isAbsolute(suffix)) continue;
    if (move.from.length > longest) {
      result = path.join(move.to, suffix);
      longest = move.from.length;
    }
  }
  return result;
}

export function flowImportEdits(text: string, flow: string, moves: readonly FileMove[]): ImportEdit[] {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) return [];
  const before = path.dirname(flow);
  const after = path.dirname(movedPath(flow, moves));
  const edits: ImportEdit[] = [];

  function update(node: unknown) {
    if (!isScalar(node) || typeof node.value !== "string" || !node.range) return;
    const previous = node.value;
    if (path.isAbsolute(previous)) return;
    const target = path.resolve(before, previous);
    const moved = movedPath(target, moves);
    if (before === after && target === moved) return;
    const relative = path.relative(after, moved).split(path.sep).join("/");
    if (path.isAbsolute(relative)) return; // A relative path cannot cross volumes.
    const next = relative.startsWith("../") ? relative : "./" + relative;
    if (next !== previous) edits.push({
      start: node.range[0], end: node.range[1], text: JSON.stringify(next),
    });
  }

  function visitFlow(node: unknown) {
    if (!isMap(node)) return;
    const instances = node.get("instances", true);
    if (!isSeq(instances)) return;
    for (const instance of instances.items) {
      if (!isMap(instance)) continue;
      const source = instance.get("source", true);
      if (isMap(source)) {
        if (source.get("type") === "file") update(source.get("data", true));
        if (source.get("type") === "inline") visitFlow(source.get("data", true));
      } else {
        visitFlow(instance.get("node", true));
      }
    }
  }

  visitFlow(doc.contents.get("node", true));
  const imports = doc.contents.get("imports", true);
  if (isMap(imports)) {
    for (const { key } of imports.items) {
      if (isScalar(key) && typeof key.value === "string" &&
          (/^\.{1,2}[/\\]/.test(key.value) || /\.flyde(?:\.[jt]s)?$/.test(key.value))) update(key);
    }
  }
  return edits;
}
