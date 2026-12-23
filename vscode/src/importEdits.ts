import { posix as path } from "path";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

export type Move = { from: string; to: string };
export type Edit = { start: number; end: number; text: string };

// VS Code URI paths use / on all platforms. Evaluate both ends against the
// original paths so a folder swap never applies the second move to the first.
export function importEdits(text: string, importer: string, moves: Move[]): Edit[] {
  const ordered = [...moves].sort((a, b) => b.from.length - a.from.length);
  function relocated(file: string) {
    const move = ordered.find(({ from }) => file === from || file.startsWith(from + "/"));
    return move ? move.to + file.slice(move.from.length) : file;
  }

  const before = path.dirname(importer);
  const after = path.dirname(relocated(importer));
  const edits: Edit[] = [];
  const flow = parseDocument(text);
  if (flow.errors.length || flow.warnings.length || !isMap(flow.contents)) {
    return [];
  }

  function update(scalar: unknown, legacy = false): string | undefined {
    if (!isScalar(scalar) || typeof scalar.value !== "string" || !scalar.range) {
      return;
    }
    const original = scalar.value;
    const local = original.replace(/\\/g, "/");
    if (!local || path.isAbsolute(local) || /^[a-z]+:/i.test(local) ||
        (legacy && (!/\.flyde(\.[jt]s)?$/.test(local) || local.startsWith("@")))) {
      return original;
    }
    const from = path.resolve(before, local);
    const to = relocated(from);
    if (from === to && before === after) {
      return original;
    }
    const drive = (p: string) => p.match(/^\/[a-z]:\//i)?.[0].toLowerCase();
    if (drive(after) !== drive(to)) {
      throw new Error("Cannot make a relative import across drives");
    }
    const relative = path.relative(after, to);
    const next = relative.startsWith("../") ? relative : "./" + relative;
    if (next !== local && relative !== local) {
      const [start, end] = scalar.range;
      // Only replace the scalar. Preserve comments, CRLF, and unrelated
      // unsaved edits. Quoting also handles names containing YAML syntax.
      edits.push({ start, end, text: JSON.stringify(next) });
      return next;
    }
    return original;
  }

  const imports = flow.get("imports", true);
  if (isMap(imports)) {
    const keys = new Set<string>();
    for (const { key } of imports.items) {
      const next = update(key, true);
      if (next === undefined || keys.has(next)) {
        throw new Error("Ambiguous import keys");
      }
      keys.add(next);
    }
  }

  function visit(node: unknown) {
    if (!isMap(node)) { return; }
    const instances = node.get("instances", true);
    if (!isSeq(instances)) { return; }
    for (const instance of instances.items) {
      if (!isMap(instance)) { continue; }
      const source = instance.get("source", true);
      if (!isMap(source)) { continue; }
      if (source.get("type") === "file") {
        update(source.get("data", true));
      } else if (source.get("type") === "inline") {
        visit(source.get("data", true));
      }
    }
  }
  visit(flow.get("node", true));
  return edits;
}
