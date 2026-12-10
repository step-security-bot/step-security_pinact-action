import { describe, it, expect } from "vitest";
import {
  parseWorkflowRef,
  validateRepository,
  parseWorkflowRun,
} from "./workflow_ref";

describe("parseWorkflowRef", () => {
  it("parses a valid ref with yaml extension", () => {
    const ref = parseWorkflowRef(
      "owner/repo/.github/workflows/test.yaml@main",
    );
    expect(ref).toEqual({
      owner: "owner",
      repo: "repo",
      workflow: "test.yaml",
      ref: "main",
    });
  });

  it("parses a valid ref with yml extension", () => {
    const ref = parseWorkflowRef(
      "owner/repo/.github/workflows/release.yml@v1.2.3",
    );
    expect(ref.workflow).toBe("release.yml");
    expect(ref.ref).toBe("v1.2.3");
  });

  it("parses a ref with hyphens and dots in names", () => {
    const ref = parseWorkflowRef(
      "my-org/my.repo/.github/workflows/ci.yaml@refs/heads/main",
    );
    expect(ref.owner).toBe("my-org");
    expect(ref.repo).toBe("my.repo");
  });

  it("throws when format is invalid", () => {
    expect(() =>
      parseWorkflowRef("owner/repo/.github/workflows/test.yaml"),
    ).toThrow();
  });

  it("throws when ref is a 40-char commit SHA", () => {
    expect(() =>
      parseWorkflowRef(
        "owner/repo/.github/workflows/test.yaml@a".padEnd(
          "owner/repo/.github/workflows/test.yaml@".length + 40,
          "0",
        ),
      ),
    ).toThrow(/branch or tag/);
  });

  it("throws when owner is dots-only", () => {
    expect(() =>
      parseWorkflowRef(".../.github/workflows/test.yaml@main"),
    ).toThrow();
  });

  it("throws when repo is dots-only", () => {
    expect(() =>
      parseWorkflowRef("owner/.../.github/workflows/test.yaml@main"),
    ).toThrow();
  });

  it("throws when workflow file has no yaml extension", () => {
    expect(() =>
      parseWorkflowRef("owner/repo/.github/workflows/test.sh@main"),
    ).toThrow();
  });
});

describe("validateRepository", () => {
  it("passes when owner and repo match exactly", () => {
    const ref = {
      owner: "owner",
      repo: "repo",
      workflow: "test.yaml",
      ref: "main",
    };
    expect(() => validateRepository(ref, "owner", "repo")).not.toThrow();
  });

  it("passes case-insensitively", () => {
    const ref = {
      owner: "Owner",
      repo: "Repo",
      workflow: "test.yaml",
      ref: "main",
    };
    expect(() => validateRepository(ref, "owner", "repo")).not.toThrow();
  });

  it("throws when owner does not match", () => {
    const ref = {
      owner: "other",
      repo: "repo",
      workflow: "test.yaml",
      ref: "main",
    };
    expect(() => validateRepository(ref, "owner", "repo")).toThrow();
  });

  it("throws when repo does not match", () => {
    const ref = {
      owner: "owner",
      repo: "other",
      workflow: "test.yaml",
      ref: "main",
    };
    expect(() => validateRepository(ref, "owner", "repo")).toThrow();
  });
});

describe("parseWorkflowRun", () => {
  it("returns run when both required fields are present", () => {
    expect(
      parseWorkflowRun({ workflow_run_id: 42, html_url: "https://example.com/run" }),
    ).toEqual({ id: 42, url: "https://example.com/run" });
  });

  it("returns undefined for null", () => {
    expect(parseWorkflowRun(null)).toBeUndefined();
  });

  it("returns undefined for a non-object", () => {
    expect(parseWorkflowRun("string")).toBeUndefined();
  });

  it("returns undefined when html_url is missing", () => {
    expect(parseWorkflowRun({ workflow_run_id: 42 })).toBeUndefined();
  });

  it("returns undefined when workflow_run_id is not a number", () => {
    expect(
      parseWorkflowRun({ workflow_run_id: "42", html_url: "https://example.com" }),
    ).toBeUndefined();
  });
});
