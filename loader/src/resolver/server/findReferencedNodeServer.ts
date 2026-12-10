import {
  CodeNode,
  FlydeNode,
  isCodeNode,
  NodeInstance,
  AdvancedCodeNode,
} from "@flyde/core";

import * as _Nodes from "@flyde/nodes/dist/all";
import { basename, join } from "path";
import { existsSync, readdirSync, readFileSync } from "fs";
import { resolveImportablePaths } from "./resolveImportablePaths";
import { findRootFromFile } from "../../auto-root";
import { deserializeFlowByPath } from "../../serdes";
import { ReferencedNodeFinder } from "./../ReferencedNodeFinder";
import { resolveCodeNodeDependencies } from "./serverUtils";

const LocalNodes = Object.values(_Nodes).reduce<Record<string, CodeNode>>(
  (acc, curr) => {
    if (isCodeNode(curr)) {
      return { ...acc, [curr.id]: curr };
    } else {
      return acc;
    }
  },
  {}
);

type NodeWithSource = FlydeNode & { sourcePath: string };

export function createServerReferencedNodeFinder(
  fullFlowPath: string
): ReferencedNodeFinder {
  return (instance: NodeInstance): FlydeNode | (CodeNode & { sourceCode: string }) => {
    // Handle the case where instance.source is undefined (likely an inline node)
    if (!instance.source) {
      return instance as unknown as FlydeNode;
    }

    switch (instance.source.type) {
      case "package": {
        const paths = getLocalOrPackagePaths(
          fullFlowPath,
          instance.source.data
        );

        const nodeWrapper = paths
          .flatMap<NodeWithSource>((path) => {
            const isVisual = path.endsWith(".flyde");

            if (isVisual) {
              try {
                const node = deserializeFlowByPath(path).node;
                // No longer adding sourcePath
                return { ...node, sourcePath: path };
              } catch (e) {
                return [];
              }
            }
            const { nodes } = resolveCodeNodeDependencies(path);

            return nodes.map((n) => ({ ...n.node, sourcePath: path }));
          })
          .find((node) => node.id === instance.nodeId);

        if (!nodeWrapper) {
          if (instance.source.data === "@flyde/nodes") {
            const maybeFromNodes = LocalNodes[instance.nodeId];

            if (!maybeFromNodes) {
              throw new Error(
                `Cannot find node ${instance.nodeId} in ${fullFlowPath}, even not in the internal copy of "@flyde/nodes"`
              );
            }

            const maybeAdvancedNode = maybeFromNodes as AdvancedCodeNode<any>;

            if (maybeAdvancedNode.editorConfig?.type === "custom") {
              const content = require("@flyde/nodes/dist/bundled-config/" +
                instance.nodeId);

              maybeAdvancedNode.editorConfig.editorComponentBundleContent =
                content;
            }

            // Add sourceCode for nodes
            if (isCodeNode(maybeFromNodes)) {
              return {
                ...maybeFromNodes,
                sourceCode: getSourceCode(instance.nodeId)
              };
            }

            // The bundle content is already included during the post-processing step
            return maybeFromNodes as FlydeNode;
          }

          throw new Error(
            `Cannot find node ${instance.nodeId} in ${instance.source.data} from ${fullFlowPath}`
          );
        }

        const maybeAdvancedNode = nodeWrapper as AdvancedCodeNode<any>;
        // read the editorComponentBundlePath if it exists
        if (
          maybeAdvancedNode.editorConfig &&
          "editorComponentBundlePath" in maybeAdvancedNode.editorConfig &&
          "type" in maybeAdvancedNode.editorConfig &&
          maybeAdvancedNode.editorConfig.type === "custom"
        ) {
          try {
            const editorComponentBundlePath = join(
              nodeWrapper.sourcePath,
              "..",
              maybeAdvancedNode.editorConfig.editorComponentBundlePath
            );
            maybeAdvancedNode.editorConfig.editorComponentBundleContent =
              readFileSync(editorComponentBundlePath, "utf-8");
          } catch (e) {
            throw new Error(
              `Cannot read editor component bundle at ${maybeAdvancedNode.editorConfig.editorComponentBundlePath}`
            );
          }
        }

        // Add sourceCode for package nodes
        if (isCodeNode(nodeWrapper)) {
          // Get source code from the node's file
          const sourceCode = getNodeSourceCode(nodeWrapper.sourcePath, instance.nodeId);
          return {
            ...nodeWrapper,
            sourceCode
          };
        }

        return nodeWrapper;
      }
      case "file": {
        let fullFilePath = join(fullFlowPath, "..", instance.source.data);

        // The imported file may have been moved to a different folder (#112).
        // If the stored relative path no longer exists, re-locate it by
        // base name within the project root.
        if (!existsSync(fullFilePath)) {
          const movedFilePath = findMovedFlydeFile(fullFlowPath, instance.source.data);
          if (movedFilePath) {
            fullFilePath = movedFilePath;
          }
        }

        // Check if the file is a .flyde file (visual flow)
        if (fullFilePath.endsWith('.flyde')) {
          const node = deserializeFlowByPath(fullFilePath).node;
          if (node.id !== instance.nodeId) {
            throw new Error(
              `Node ID mismatch: expected ${instance.nodeId} but found ${node.id} in ${fullFilePath}`
            );
          }
          return node as unknown as FlydeNode;
        }

        // Update editorComponentBundlePath if it exists
        const resolved = resolveCodeNodeDependencies(fullFilePath);

        const node = resolved.nodes.find(
          ({ node }) => node.id === instance.nodeId
        );

        if (!node) {
          throw new Error(
            `Cannot find node ${instance.nodeId} in ${fullFilePath}`
          );
        }

        const maybeAdvancedNode = node.node as AdvancedCodeNode<any>;
        // read the editorComponentBundlePath if it exists
        if (
          maybeAdvancedNode.editorConfig &&
          "editorComponentBundlePath" in maybeAdvancedNode.editorConfig &&
          "type" in maybeAdvancedNode.editorConfig &&
          maybeAdvancedNode.editorConfig.type === "custom"
        ) {
          const fullPath = join(
            fullFlowPath,
            "..",
            maybeAdvancedNode.editorConfig.editorComponentBundlePath
          );
          const fileContent = readFileSync(fullPath, "utf-8");
          maybeAdvancedNode.editorConfig.editorComponentBundleContent =
            fileContent;
        }

        // Add sourceCode for file nodes
        if (isCodeNode(node.node)) {
          const sourceCode = getNodeSourceCode(fullFilePath, instance.nodeId);
          return {
            ...node.node,
            sourceCode
          };
        }

        return node.node;
      }
      case "inline": {
        return instance.source.data;
      }
      default: {
        throw new Error(`Unknown node source type: ${instance.source.type}`);
      }
    }
  };
}

const FLYDE_FILE_EXTENSIONS = [".flyde", ".flyde.js", ".flyde.ts"];

// Base-name fallback for moved imports (#112): breadth-first search under
// the project root, shallowest match wins, max depth 7 (same as the vscode scan).
function findMovedFlydeFile(fullFlowPath: string, importPath: string): string | null {
  const fileName = basename(importPath);

  if (!FLYDE_FILE_EXTENSIONS.some((ext) => fileName.endsWith(ext))) {
    return null;
  }

  const rootPath = findRootFromFile(fullFlowPath);
  if (!rootPath) {
    return null;
  }

  let level: string[] = [rootPath];

  for (let depth = 0; depth < 7 && level.length > 0; depth++) {
    const nextLevel: string[] = [];

    for (const dir of level) {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch (e) {
        continue;
      }

      for (const entry of entries) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) {
          continue;
        }

        const fullPath = join(dir, entry.name);

        if (entry.isDirectory()) {
          nextLevel.push(fullPath);
        } else if (entry.name === fileName) {
          return fullPath;
        }
      }
    }

    level = nextLevel;
  }

  return null;
}

function getLocalOrPackagePaths(fullFlowPath: string, importPath: string) {
  let fullImportPath = join(fullFlowPath, "..", importPath);

  if (!existsSync(fullImportPath) && importPath.startsWith(".")) {
    const movedFilePath = findMovedFlydeFile(fullFlowPath, importPath);
    if (movedFilePath) {
      fullImportPath = movedFilePath;
    }
  }

  if (existsSync(fullImportPath)) {
    return [fullImportPath];
  } else {
    try {
      return resolveImportablePaths(fullFlowPath, importPath);
    } catch (e) {
      if (importPath !== "@flyde/nodes") {
        throw new Error(`Cannot find module ${importPath} in ${fullFlowPath}`);
      }
      return [];
    }
  }
}

// Helper function to get the source code of a node from a file
function getNodeSourceCode(filePath: string, nodeId: string): string {
  try {
    const fileContent = readFileSync(filePath, "utf-8");
    return fileContent;
  } catch (e) {
    return `// Error loading source code: ${e.message}`;
  }
}

// Helper function to get the source code of a node
function getSourceCode(nodeId: string): string {
  try {
    // Try to find the actual implementation in the nodes package
    const nodePath = require.resolve(`@flyde/nodes/dist/${nodeId}`);
    const fileContent = readFileSync(nodePath, "utf-8");
    return fileContent;
  } catch (e) {
    try {
      // Fallback to the bundled version
      const nodeContent = require(`@flyde/nodes/dist/all`)[nodeId];
      return `// Bundled content\n${JSON.stringify(nodeContent, null, 2)}`;
    } catch (err) {
      return `// Error loading nodes source code: ${e.message}`;
    }
  }
}

// Example of how to import and use the bundled configs:
/*
// Import all bundled configs
const bundledConfigs = require('@flyde/nodes/dist/bundled-config');

// Access a specific node bundle
const inlineValueBundle = bundledConfigs.InlineValue;

// Or import a specific node directly
const nodeBundle = require('@flyde/nodes/dist/bundled-config/InlineValue');

// Each import provides the full bundle JavaScript as a string
*/
