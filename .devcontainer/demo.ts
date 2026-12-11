import { mkdirSync, writeFileSync } from "fs";
import {
  updateFlowTextForRenames,
  updateImportsForRenames,
} from "../vscode/src/updateImportsOnRename";

const flowPath = "/proj/a.flyde";
const before = [
  "imports:",
  '  "./b.flyde": AddOne',
  '  "@flyde/nodes": Add',
  "node:",
  "  id: TestLocalVisualImport",
  "",
].join("\n");
const renames = [
  { oldPath: "/proj/b.flyde", newPath: "/proj/nested/b.flyde" },
];
const after = updateFlowTextForRenames(flowPath, before, renames);
const importsAfter = updateImportsForRenames(
  flowPath,
  { "./b.flyde": ["AddOne"], "@flyde/nodes": ["Add"] },
  renames
);
const assertions = [
  {
    label: 'import key rewritten: "./b.flyde" -> "./nested/b.flyde"',
    pass: !!after && after.includes('"./nested/b.flyde": AddOne'),
  },
  {
    label: "node id untouched (TestLocalVisualImport stays)",
    pass: !!after && after.includes("id: TestLocalVisualImport"),
  },
  {
    label: "package import untouched (@flyde/nodes)",
    pass: !!after && after.includes('"@flyde/nodes": Add'),
  },
  {
    label: "imports record matches rewritten text",
    pass:
      JSON.stringify(importsAfter) ===
      JSON.stringify({
        "./nested/b.flyde": ["AddOne"],
        "@flyde/nodes": ["Add"],
      }),
  },
];
mkdirSync("/tmp/demo-out", { recursive: true });
writeFileSync(
  "/tmp/demo-out/steps.json",
  JSON.stringify({ before, after, renames, assertions }, null, 2)
);
console.log("BEFORE:\n" + before);
console.log("AFTER:\n" + after);
console.log(JSON.stringify(assertions, null, 2));
if (assertions.some((a) => !a.pass)) process.exit(1);
