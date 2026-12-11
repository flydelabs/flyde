import {
  updateFlowTextForRenames,
  updateImportsForRenames,
} from "./updateImportsOnRename";

describe("updateImportsForRenames", () => {
  it("rewrites a relative import after the target moves to a subfolder", () => {
    const res = updateImportsForRenames(
      "/proj/a.flyde",
      { "./b.flyde": ["AddOne"] },
      [{ oldPath: "/proj/b.flyde", newPath: "/proj/nested/b.flyde" }]
    );
    expect(res).toEqual({ "./nested/b.flyde": ["AddOne"] });
  });

  it("rewrites ../ imports when the target moves up", () => {
    const res = updateImportsForRenames(
      "/proj/flows/a.flyde",
      { "../shared/b.flyde": ["AddOne"] },
      [{ oldPath: "/proj/shared/b.flyde", newPath: "/proj/b.flyde" }]
    );
    expect(res).toEqual({ "../b.flyde": ["AddOne"] });
  });

  it("leaves package imports and unrelated files untouched", () => {
    const res = updateImportsForRenames(
      "/proj/a.flyde",
      { "@flyde/nodes": ["Add"], "./c.flyde": ["Other"] },
      [{ oldPath: "/proj/b.flyde", newPath: "/proj/nested/b.flyde" }]
    );
    expect(res).toBeNull();
  });

  it("merges node ids when two imports land on the same new key", () => {
    const res = updateImportsForRenames(
      "/proj/a.flyde",
      { "./b.flyde": ["AddOne"], "./nested/b.flyde": ["AddTwo"] },
      [{ oldPath: "/proj/b.flyde", newPath: "/proj/nested/b.flyde" }]
    );
    expect(res).toEqual({ "./nested/b.flyde": ["AddOne", "AddTwo"] });
  });
});

describe("updateFlowTextForRenames", () => {
  const flow = [
    "imports:",
    '  "./b.flyde": AddOne',
    "node:",
    "  id: TestLocalVisualImport",
    "",
  ].join("\n");

  it("rewrites the import key line and preserves the rest", () => {
    const res = updateFlowTextForRenames("/proj/a.flyde", flow, [
      { oldPath: "/proj/b.flyde", newPath: "/proj/nested/b.flyde" },
    ]);
    expect(res).toContain('"./nested/b.flyde": AddOne');
    expect(res).toContain("id: TestLocalVisualImport");
  });

  it("returns null when no import matches a rename", () => {
    const res = updateFlowTextForRenames("/proj/a.flyde", flow, [
      { oldPath: "/proj/other.flyde", newPath: "/proj/nested/other.flyde" },
    ]);
    expect(res).toBeNull();
  });
});
