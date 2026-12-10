import { describe, it, expect } from "vitest";
import { normalizeFixedFile, listDeletedDirs } from "./list_fixed_files";

describe("normalizeFixedFile", () => {
  it("returns a simple relative path unchanged", () => {
    expect(normalizeFixedFile("src/foo.ts")).toBe("src/foo.ts");
  });

  it("strips a trailing slash (git ls-files adds one for dirs)", () => {
    expect(normalizeFixedFile("src/dir/")).toBe("src/dir");
  });

  it("strips a leading ./", () => {
    expect(normalizeFixedFile("./src/foo.ts")).toBe("src/foo.ts");
  });

  it("collapses redundant path components", () => {
    expect(normalizeFixedFile("src/./a/../b.ts")).toBe("src/b.ts");
  });

  it("throws for a path that resolves to the root directory (.)", () => {
    expect(() => normalizeFixedFile(".")).toThrow();
    expect(() => normalizeFixedFile("./")).toThrow();
  });

  it("throws for an absolute path", () => {
    expect(() => normalizeFixedFile("/etc/passwd")).toThrow();
  });

  it("throws for a path that escapes the root (../)", () => {
    expect(() => normalizeFixedFile("../outside")).toThrow();
  });
});

describe("listDeletedDirs", () => {
  it("returns dirs that have no new paths under them", () => {
    expect(listDeletedDirs(["old-dir"], [])).toEqual(["old-dir"]);
  });

  it("excludes a dir when a new file is added under it", () => {
    expect(listDeletedDirs(["old-dir"], ["old-dir/newfile.ts"])).toEqual([]);
  });

  it("excludes a dir when a deeply nested new file is added under it", () => {
    expect(
      listDeletedDirs(["old-dir"], ["old-dir/sub/deep/file.ts"]),
    ).toEqual([]);
  });

  it("handles multiple dirs, keeping only those without new paths", () => {
    const result = listDeletedDirs(
      ["dir-a", "dir-b"],
      ["dir-a/file.ts"],
    );
    expect(result).toEqual(["dir-b"]);
  });

  it("returns empty when listedDirs is empty", () => {
    expect(listDeletedDirs([], ["some/file.ts"])).toEqual([]);
  });
});
