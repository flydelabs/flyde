import * as path from "path";
import { FlydeFlow, VisualNode } from "@flyde/core";

export interface FileRenameEntry {
  oldPath: string;
  newPath: string;
}

interface FlowUpdateResult {
  changed: boolean;
  flow: FlydeFlow;
}

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function isRelativeSpecifier(specifier: string): boolean {
  const posix = toPosixPath(specifier);
  return posix.startsWith("./") || posix.startsWith("../");
}

export function remapPathForRenames(
  absPath: string,
  renames: FileRenameEntry[]
): string | null {
  const normalizedTarget = path.posix.normalize(toPosixPath(absPath));

  for (const entry of renames) {
    const oldNorm = path.posix
      .normalize(toPosixPath(entry.oldPath))
      .replace(/\/+$/, "");
    const newNorm = path.posix
      .normalize(toPosixPath(entry.newPath))
      .replace(/\/+$/, "");

    if (normalizedTarget === oldNorm) {
      return newNorm;
    }

    const dirPrefix = `${oldNorm}/`;
    if (normalizedTarget.startsWith(dirPrefix)) {
      const suffix = normalizedTarget.slice(dirPrefix.length);
      return `${newNorm}/${suffix}`;
    }
  }

  return null;
}

function formatRelativePath(
  fromDir: string,
  targetFile: string,
  preferDotSlash: boolean
): string {
  const rel = path.posix.relative(toPosixPath(fromDir), toPosixPath(targetFile));
  if (!rel || rel === ".") {
    return preferDotSlash ? "./" : ".";
  }
  if (rel.startsWith("./") || rel.startsWith("../")) {
    return rel;
  }
  return preferDotSlash ? `./${rel}` : rel;
}

function remapSourcePath(
  rawSourceData: string,
  oldFlowDir: string,
  newFlowDir: string,
  renames: FileRenameEntry[],
  requireRelativePrefix: boolean
): { changed: boolean; nextData: string } {
  const posixData = toPosixPath(rawSourceData);
  if (!posixData || path.posix.isAbsolute(posixData)) {
    return { changed: false, nextData: rawSourceData };
  }

  const hadDotSlash = posixData.startsWith("./");
  const isExplicitRelative = hadDotSlash || posixData.startsWith("../");

  if (requireRelativePrefix && !isExplicitRelative) {
    return { changed: false, nextData: rawSourceData };
  }

  const oldResolvedTarget = path.posix.normalize(
    path.posix.join(oldFlowDir, posixData)
  );
  const remappedTarget = remapPathForRenames(oldResolvedTarget, renames);
  const finalTarget = remappedTarget ?? oldResolvedTarget;

  const preferDotSlash = requireRelativePrefix || hadDotSlash;
  const nextData = formatRelativePath(newFlowDir, finalTarget, preferDotSlash);

  return {
    changed: nextData !== rawSourceData,
    nextData,
  };
}

function updateVisualNodeSources(
  node: VisualNode,
  oldFlowDir: string,
  newFlowDir: string,
  renames: FileRenameEntry[]
): { changed: boolean; node: VisualNode } {
  if (!node || !Array.isArray(node.instances)) {
    return { changed: false, node };
  }

  let changed = false;
  const nextInstances = node.instances.map((instance) => {
    const anyIns = instance as any;
    let nextIns = instance;

    if (anyIns.source && typeof anyIns.source === "object") {
      const source = anyIns.source;

      if (source.type === "file" && typeof source.data === "string") {
        const res = remapSourcePath(
          source.data,
          oldFlowDir,
          newFlowDir,
          renames,
          false
        );
        if (res.changed) {
          changed = true;
          nextIns = {
            ...nextIns,
            source: {
              ...source,
              data: res.nextData,
            },
          };
        }
      } else if (
        source.type === "package" &&
        typeof source.data === "string" &&
        isRelativeSpecifier(source.data)
      ) {
        const res = remapSourcePath(
          source.data,
          oldFlowDir,
          newFlowDir,
          renames,
          true
        );
        if (res.changed) {
          changed = true;
          nextIns = {
            ...nextIns,
            source: {
              ...source,
              data: res.nextData,
            },
          };
        }
      } else if (
        source.type === "inline" &&
        source.data &&
        Array.isArray(source.data.instances)
      ) {
        const nested = updateVisualNodeSources(
          source.data,
          oldFlowDir,
          newFlowDir,
          renames
        );
        if (nested.changed) {
          changed = true;
          nextIns = {
            ...nextIns,
            source: {
              ...source,
              data: nested.node,
            },
          };
        }
      }
    }

    if (anyIns.node && Array.isArray(anyIns.node.instances)) {
      const nestedLegacy = updateVisualNodeSources(
        anyIns.node,
        oldFlowDir,
        newFlowDir,
        renames
      );
      if (nestedLegacy.changed) {
        changed = true;
        nextIns = {
          ...nextIns,
          node: nestedLegacy.node,
        } as any;
      }
    }

    return nextIns;
  });

  if (!changed) {
    return { changed: false, node };
  }

  return {
    changed: true,
    node: {
      ...node,
      instances: nextInstances,
    },
  };
}

export function hasAffectedLegacyImports(
  rawYaml: string,
  flowOldPath: string,
  flowNewPath: string,
  renames: FileRenameEntry[]
): boolean {
  const importsBlockMatch = rawYaml.match(
    /^imports:\s*\n((?:[ \t]+[^\n]*\n?)*)/m
  );
  if (!importsBlockMatch) {
    return false;
  }

  const oldFlowDir = path.posix.dirname(
    path.posix.normalize(toPosixPath(flowOldPath))
  );
  const newFlowDir = path.posix.dirname(
    path.posix.normalize(toPosixPath(flowNewPath))
  );

  const lines = importsBlockMatch[1].split(/\r?\n/);
  for (const line of lines) {
    const keyMatch = line.match(
      /^[ \t]+(?:"([^"]+)"|'([^']+)'|([^:\s]+))\s*:/
    );
    if (!keyMatch) {
      continue;
    }
    const rawKey = keyMatch[1] ?? keyMatch[2] ?? keyMatch[3];
    if (!rawKey || !isRelativeSpecifier(rawKey)) {
      continue;
    }
    const res = remapSourcePath(rawKey, oldFlowDir, newFlowDir, renames, true);
    if (res.changed) {
      return true;
    }
  }

  return false;
}

export function updateFlowReferencesOnRename(
  flow: FlydeFlow,
  flowOldPath: string,
  flowNewPath: string,
  renames: FileRenameEntry[],
  rawYaml?: string
): FlowUpdateResult {
  const oldFlowDir = path.posix.dirname(
    path.posix.normalize(toPosixPath(flowOldPath))
  );
  const newFlowDir = path.posix.dirname(
    path.posix.normalize(toPosixPath(flowNewPath))
  );

  const nodeResult = updateVisualNodeSources(
    flow.node,
    oldFlowDir,
    newFlowDir,
    renames
  );

  let importsChanged = false;
  let nextImports = flow.imports;

  if (flow.imports && Object.keys(flow.imports).length > 0) {
    const updatedImports: Record<string, string[]> = {};
    for (const [importKey, importedNodes] of Object.entries(flow.imports)) {
      if (!isRelativeSpecifier(importKey)) {
        updatedImports[importKey] = importedNodes;
        continue;
      }
      const res = remapSourcePath(
        importKey,
        oldFlowDir,
        newFlowDir,
        renames,
        true
      );
      if (res.changed) {
        importsChanged = true;
      }
      if (res.nextData in updatedImports) {
        updatedImports[res.nextData] = Array.from(
          new Set([...updatedImports[res.nextData], ...importedNodes])
        );
      } else {
        updatedImports[res.nextData] = importedNodes;
      }
    }
    if (importsChanged) {
      nextImports = updatedImports;
    }
  }

  const legacyChanged =
    rawYaml !== undefined &&
    hasAffectedLegacyImports(rawYaml, flowOldPath, flowNewPath, renames);

  const changed = nodeResult.changed || importsChanged || legacyChanged;
  if (!changed) {
    return { changed: false, flow };
  }

  const updatedFlow: FlydeFlow = {
    ...flow,
    node: nodeResult.node,
  };
  if (nextImports !== undefined) {
    updatedFlow.imports = nextImports;
  }

  return { changed: true, flow: updatedFlow };
}
