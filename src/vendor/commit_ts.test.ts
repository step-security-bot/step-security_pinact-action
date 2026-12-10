import { Buffer } from "node:buffer";
import { describe, it, expect } from "vitest";
import {
  validateOptions,
  validateTree,
  removeDeletionsUnderSymlinks,
  replaceParents,
  listParentDirs,
  pickReplacedParents,
  validateCommitSHA,
  tryInlineUtf8,
  createSymlinkTreeEntry,
} from "./commit_ts";

// helpers to build typed tree entries without importing the private types
const file = (path: string, mode: "100644" | "100755" | "120000" = "100644") =>
  ({ path, sha: "abc123", mode, type: "blob" }) as Parameters<typeof validateTree>[0][number];

const deleted = (path: string) =>
  ({ path, sha: null, mode: "100644" }) as Parameters<typeof validateTree>[0][number];

const symlink = (path: string) =>
  ({ path, sha: "abc123", mode: "120000", type: "blob" }) as Parameters<typeof validateTree>[0][number];

describe("validateOptions", () => {
  const base = { owner: "o", repo: "r", branch: "main", message: "msg" };

  it("passes for a fully specified options object", () => {
    expect(() => validateOptions(base)).not.toThrow();
  });

  it("throws when owner is missing", () => {
    expect(() => validateOptions({ ...base, owner: "" })).toThrow(/owner/);
  });

  it("throws when repo is missing", () => {
    expect(() => validateOptions({ ...base, repo: "" })).toThrow(/repo/);
  });

  it("throws when branch is missing", () => {
    expect(() => validateOptions({ ...base, branch: "" })).toThrow(/branch/);
  });

  it("throws when message is missing", () => {
    expect(() => validateOptions({ ...base, message: "" })).toThrow(/message/);
  });
});

describe("validateTree", () => {
  it("passes for a tree with no symlinks", () => {
    expect(() => validateTree([file("a.ts"), file("b.ts")])).not.toThrow();
  });

  it("passes for a symlink with no files under it", () => {
    expect(() => validateTree([symlink("link"), file("other.ts")])).not.toThrow();
  });

  it("throws when a file is nested under a symlink", () => {
    expect(() =>
      validateTree([symlink("link"), file("link/nested.ts")]),
    ).toThrow(/symlink/);
  });

  it("throws when a symlink is under a regular file (not a dir)", () => {
    expect(() =>
      validateTree([file("file.txt"), symlink("file.txt/link")]),
    ).toThrow();
  });

  it("passes for an empty tree", () => {
    expect(() => validateTree([])).not.toThrow();
  });
});

describe("removeDeletionsUnderSymlinks", () => {
  it("keeps deletions that are not under any symlink", () => {
    const tree = [symlink("link"), deleted("other/file.ts")];
    expect(removeDeletionsUnderSymlinks(tree)).toHaveLength(2);
  });

  it("removes a deletion that is directly under a symlink", () => {
    const tree = [symlink("link"), deleted("link/file.ts")];
    const result = removeDeletionsUnderSymlinks(tree);
    expect(result.some((e) => e.path === "link/file.ts")).toBe(false);
    expect(result.some((e) => e.path === "link")).toBe(true);
  });

  it("is a no-op when there are no symlinks", () => {
    const tree = [file("a.ts"), deleted("b.ts")];
    expect(removeDeletionsUnderSymlinks(tree)).toEqual(tree);
  });
});

describe("replaceParents", () => {
  it("prepends a deletion for each replaced parent", () => {
    const tree = [file("parent/child.ts"), file("other.ts")];
    const result = replaceParents(tree, ["parent"]);
    expect(result.some((e) => e.path === "parent" && e.sha === null)).toBe(true);
    expect(result.some((e) => e.path === "other.ts")).toBe(true);
    // regular files under the replaced parent are kept (only deletions are filtered out)
    expect(result.some((e) => e.path === "parent/child.ts")).toBe(true);
  });

  it("removes deletion entries that are under a replaced parent", () => {
    const tree = [deleted("parent/removed.ts"), file("other.ts")];
    const result = replaceParents(tree, ["parent"]);
    expect(result.some((e) => e.path === "parent/removed.ts")).toBe(false);
    expect(result.some((e) => e.path === "parent" && e.sha === null)).toBe(true);
  });
});

describe("listParentDirs", () => {
  it("returns unique parent directories of non-deleted entries", () => {
    const tree = [file("a/b/c.ts"), file("a/b/d.ts"), deleted("a/b/e.ts")];
    const parents = listParentDirs(tree);
    expect(parents).toContain("a");
    expect(parents).toContain("a/b");
  });

  it("does not include the entry path itself", () => {
    const parents = listParentDirs([file("a/b.ts")]);
    expect(parents).not.toContain("a/b.ts");
  });

  it("returns empty for top-level files", () => {
    expect(listParentDirs([file("root.ts")])).toEqual([]);
  });

  it("deduplicates shared parents", () => {
    const tree = [file("a/b.ts"), file("a/c.ts")];
    const parents = listParentDirs(tree);
    expect(parents.filter((p) => p === "a")).toHaveLength(1);
  });
});

describe("pickReplacedParents", () => {
  it("adds Blob entries to the replaced list", () => {
    const map = new Map([["parent", "Blob"]]);
    expect(pickReplacedParents(map)).toEqual(["parent"]);
  });

  it("throws when a Commit (submodule) entry is found", () => {
    const map = new Map([["sub", "Commit"]]);
    expect(() => pickReplacedParents(map)).toThrow(/submodule/);
  });

  it("ignores null entries (path not in base tree)", () => {
    const map = new Map<string, string | null>([["missing", null]]);
    expect(pickReplacedParents(map)).toEqual([]);
  });

  it("ignores Tree entries", () => {
    const map = new Map([["dir", "Tree"]]);
    expect(pickReplacedParents(map)).toEqual([]);
  });
});

describe("validateCommitSHA", () => {
  it("accepts a valid 40-char hex SHA", () => {
    const sha = "a".repeat(40);
    expect(validateCommitSHA(sha, "/some/dir")).toBe(sha);
  });

  it("accepts a valid 64-char hex SHA", () => {
    const sha = "b".repeat(64);
    expect(validateCommitSHA(sha, "/some/dir")).toBe(sha);
  });

  it("throws for a SHA that is too short", () => {
    expect(() => validateCommitSHA("abc123", "/some/dir")).toThrow();
  });

  it("throws for a SHA containing non-hex characters", () => {
    expect(() => validateCommitSHA("g".repeat(40), "/some/dir")).toThrow();
  });
});

describe("tryInlineUtf8", () => {
  it("returns the string for valid UTF-8 content", () => {
    const buf = Buffer.from("hello world", "utf8");
    expect(tryInlineUtf8(buf)).toBe("hello world");
  });

  it("returns the string for multi-byte UTF-8 characters", () => {
    const buf = Buffer.from("こんにちは", "utf8");
    expect(tryInlineUtf8(buf)).toBe("こんにちは");
  });

  it("returns undefined for binary content that is not valid UTF-8", () => {
    // 0xff 0xfe is not valid UTF-8
    const buf = Buffer.from([0xff, 0xfe, 0x00, 0x01]);
    expect(tryInlineUtf8(buf)).toBeUndefined();
  });
});

describe("createSymlinkTreeEntry", () => {
  it("creates a tree entry with mode 120000 and the given target as content", () => {
    const entry = createSymlinkTreeEntry({ path: "link", target: "../real" });
    expect(entry.path).toBe("link");
    expect(entry.mode).toBe("120000");
    expect(entry.type).toBe("blob");
    expect(entry.content).toBe("../real");
  });
});
