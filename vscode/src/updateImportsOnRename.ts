import { dirname, relative, resolve, sep } from "path";

/**
 * When a .flyde file is moved/renamed, flows that import it by relative
 * path (e.g. `"./b.flyde": AddOne`) break. This helper rewrites those
 * import keys so they point at the file's new location.
 *
 * Pure and dependency-free so it can be unit tested outside VS Code.
 */

export interface RenamePair {
  oldPath: string;
  newPath: string;
}

const toPosix = (p: string) => p.split(sep).join("/");

/** Relative import keys always use posix separators and a ./ prefix. */
export function toImportKey(fromDir: string, targetPath: string): string {
  const rel = toPosix(relative(fromDir, targetPath));
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export function isPathImportKey(key: string): boolean {
  return key.startsWith("./") || key.startsWith("../") || key.startsWith("/");
}

/**
 * Rewrite the `imports` record of one flow file after renames.
 * Returns the updated record, or null when nothing changed.
 */
export function updateImportsForRenames(
  flowPath: string,
  imports: Record<string, string[]>,
  renames: RenamePair[]
): Record<string, string[]> | null {
  const flowDir = dirname(flowPath);
  let changed = false;
  const next: Record<string, string[]> = {};

  for (const [key, nodeIds] of Object.entries(imports)) {
    if (!isPathImportKey(key)) {
      next[key] = nodeIds;
      continue;
    }
    const resolved = resolve(flowDir, key);
    const hit = renames.find((r) => resolve(r.oldPath) === resolved);
    if (!hit) {
      next[key] = [...(next[key] ?? []), ...nodeIds];
      continue;
    }
    const newKey = toImportKey(flowDir, hit.newPath);
    next[newKey] = [...(next[newKey] ?? []), ...nodeIds];
    changed = true;
  }

  return changed ? next : null;
}

/**
 * Rewrite a raw .flyde (YAML) document's import keys in place, preserving
 * the rest of the document byte-for-byte outside the imports block lines
 * that change. Only simple `"<path>":` / `'<path>':` / `<path>:` key lines
 * under the top-level `imports:` block are touched.
 */
export function updateFlowTextForRenames(
  flowPath: string,
  text: string,
  renames: RenamePair[]
): string | null {
  const flowDir = dirname(flowPath);
  const lines = text.split("\n");
  let inImports = false;
  let changed = false;

  const out = lines.map((line) => {
    if (/^imports:\s*$/.test(line)) {
      inImports = true;
      return line;
    }
    if (inImports && /^\S/.test(line)) {
      inImports = false;
    }
    if (!inImports) return line;

    const m = line.match(/^(\s+)(["']?)([^"':]+)\2(\s*:.*)$/);
    if (!m) return line;
    const [, indent, quote, key, rest] = m;
    if (!isPathImportKey(key)) return line;
    const resolved = resolve(flowDir, key);
    const hit = renames.find((r) => resolve(r.oldPath) === resolved);
    if (!hit) return line;
    changed = true;
    const newKey = toImportKey(flowDir, hit.newPath);
    return `${indent}${quote}${newKey}${quote}${rest}`;
  });

  return changed ? out.join("\n") : null;
}
