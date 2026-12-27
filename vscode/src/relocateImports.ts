import * as path from "path";
import { isMap, isScalar, isSeq, parseDocument, Scalar } from "yaml";

export type Move = { from: string; to: string };
export type ImportEdit = { start: number; end: number; text: string };

// Apply exactly one mapping in the original coordinate space. In a batch,
// destinations can be sources too. A child move takes priority over its parent.
function relocate(
  file: string,
  moves: readonly Move[],
  paths: path.PlatformPath
) {
  let best: Move | undefined;
  for (const move of moves) {
    const tail = paths.relative(move.from, file);
    if (
      tail === ".." ||
      tail.startsWith(".." + paths.sep) ||
      paths.isAbsolute(tail)
    ) {
      continue;
    }
    if (!best || move.from.length > best.from.length) {
      best = move;
    }
  }
  return best ? paths.resolve(best.to, paths.relative(best.from, file)) : file;
}

export function relocateImports(
  text: string,
  owner: string,
  moves: readonly Move[],
  paths: path.PlatformPath = path
): ImportEdit[] {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) {
    return [];
  }

  const folder = paths.dirname(owner);
  const nextFolder = paths.dirname(relocate(owner, moves, paths));
  const edits: ImportEdit[] = [];
  function replace(node: unknown, legacy = false) {
    if (
      !isScalar(node) ||
      typeof node.value !== "string" ||
      !node.range ||
      node.anchor ||
      node.tag
    ) {
      return;
    }
    if (
      node.type === Scalar.BLOCK_LITERAL ||
      node.type === Scalar.BLOCK_FOLDED
    ) {
      return;
    }
    const spec = node.value;
    // The scanner also emits bare paths (Child.flyde). Legacy keys can
    // name packages, so use the same file suffixes as the loader migration.
    if (
      !spec ||
      path.win32.isAbsolute(spec) ||
      /^[a-z][\w+.-]*:/i.test(spec) ||
      (legacy && !/\.flyde(?:\.[jt]s)?$/.test(spec))
    ) {
      return;
    }
    const target = relocate(paths.resolve(folder, spec), moves, paths);
    if (paths.resolve(nextFolder, spec) === target) {
      return;
    }

    let relative = paths.relative(nextFolder, target);
    if (!relative || paths.isAbsolute(relative)) {
      return; // A relative reference cannot cross Windows drives.
    }
    if (paths.sep === "\\") {
      relative = relative.replace(/\\/g, "/");
    }
    if (!relative.startsWith("../")) {
      relative = "./" + relative;
    }

    // YAML ranges end before the trailing comment. Replace this scalar
    // only, keeping CRLF, inline maps, comments and all other bytes intact.
    const [start, end] = node.range;
    const encoded =
      node.type === Scalar.QUOTE_SINGLE && !/[\r\n]/.test(relative)
        ? "'" + relative.replace(/'/g, "''") + "'"
        : node.type === Scalar.PLAIN && /^[\w./-]+$/.test(relative)
          ? relative
          : JSON.stringify(relative);
    edits.push({ start, end, text: encoded });
  }

  function visit(visual: unknown) {
    if (!isMap(visual)) {
      return;
    }
    const instances = visual.get("instances", true);
    if (!isSeq(instances)) {
      return;
    }
    for (const instance of instances.items) {
      if (!isMap(instance)) {
        continue;
      }
      const source = instance.get("source", true);
      if (isMap(source)) {
        const type = source.get("type");
        if (type === "file") {
          replace(source.get("data", true));
        } else if (type === "inline") {
          visit(source.get("data", true));
        }
      } else if (!source) {
        visit(instance.get("node", true));
      }
    }
  }

  const imports = doc.get("imports", true);
  if (isMap(imports)) {
    for (const entry of imports.items) {
      replace(entry.key, true);
    }
  }
  visit(doc.get("node", true));
  if (!edits.length) {
    return [];
  }

  // A rename can collide with a pre-existing legacy key. Reject the whole
  // document in that case instead of leaving a partially updated flow.
  edits.sort((a, b) => b.start - a.start);
  const next = edits.reduce(
    (result, edit) =>
      result.slice(0, edit.start) + edit.text + result.slice(edit.end),
    text
  );
  return parseDocument(next).errors.length ? [] : edits;
}
