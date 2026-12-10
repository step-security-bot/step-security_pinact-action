import { describe, it, expect } from "vitest";
import { regionFromKeyId } from "./github_app_jwt_aws_kms";

describe("regionFromKeyId", () => {
  it("extracts region from a key ARN", () => {
    expect(
      regionFromKeyId(
        "arn:aws:kms:us-east-1:123456789012:key/00000000-0000-0000-0000-000000000000",
      ),
    ).toBe("us-east-1");
  });

  it("extracts region from an alias ARN", () => {
    expect(
      regionFromKeyId("arn:aws:kms:eu-west-2:123456789012:alias/my-key"),
    ).toBe("eu-west-2");
  });

  it("returns empty string for a bare key id", () => {
    expect(regionFromKeyId("00000000-0000-0000-0000-000000000000")).toBe("");
  });

  it("returns empty string for an alias name", () => {
    expect(regionFromKeyId("alias/my-key")).toBe("");
  });

  it("handles ARN with missing region segment", () => {
    expect(regionFromKeyId("arn:aws:kms::123456789012:key/abc")).toBe("");
  });
});
