import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from "path";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

export interface FileMove {
  oldPath: string;
  newPath: string;
}

export const isFlydePath = (path: string) => /\.flyde(?:\.[jt]s)?$/.test(path);

function movedPath(file: string, moves: readonly FileMove[], reverse = false) {
  for (const { oldPath, newPath } of moves) {
    const from = reverse ? newPath : oldPath;
    const suffix = relative(from, file);
    if (
      suffix !== ".." &&
      !suffix.startsWith(".." + sep) &&
      !isAbsolute(suffix)
    ) {
      return join(reverse ? oldPath : newPath, suffix);
    }
  }
  return file;
}

export function getFlowImportEdits(
  text: string,
  newFlowPath: string,
  moves: readonly FileMove[]
) {
  const edits: { start: number; end: number; text: string }[] = [];
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.get("node"))) {
    return edits;
  }

  const oldDir = dirname(movedPath(newFlowPath, moves, true));
  const newDir = dirname(newFlowPath);

  function updatePath(scalar: unknown, importKeys?: Set<string>) {
    if (!isScalar(scalar) || !scalar.range || typeof scalar.value !== "string") {
      return;
    }
    const original = scalar.value.replace(/\\/g, "/");
    if (!isFlydePath(original) || win32.isAbsolute(original)) {
      return;
    }

    const target = movedPath(resolve(oldDir, original), moves);
    if (resolve(newDir, original) === target) {
      return;
    }
    let path = relative(newDir, target).split(sep).join("/");
    if (!path || isAbsolute(path)) {
      return;
    }
    if (original.startsWith("./") && !path.startsWith("../")) {
      path = "./" + path;
    }
    while (importKeys?.has(path)) {
      path = "./" + path;
    }
    importKeys?.add(path);
    const [start, end] = scalar.range;
    edits.push({ start, end, text: JSON.stringify(path) });
  }

  function visitInstances(instances: unknown) {
    if (!isSeq(instances)) {
      return;
    }
    for (const instance of instances.items) {
      if (!isMap(instance)) {
        continue;
      }
      const source = instance.get("source");
      if (!isMap(source)) {
        continue;
      }
      if (source.get("type") === "file") {
        updatePath(source.get("data", true));
      } else if (source.get("type") === "inline") {
        visitInstances(source.getIn(["data", "instances"]));
      }
    }
  }

  visitInstances(doc.getIn(["node", "instances"]));
  const imports = doc.get("imports");
  if (isMap(imports)) {
    const keys = new Set(
      imports.items.map(({ key }) => (isScalar(key) ? String(key.value) : ""))
    );
    for (const { key } of imports.items) {
      updatePath(key, keys);
    }
  }
  return edits;
}
