import { describe, it, expect } from "vitest";
import { hasExpired } from "./github_app_token";

describe("hasExpired", () => {
  it("returns true for a time in the past", () => {
    expect(hasExpired("2000-01-01T00:00:00Z")).toBe(true);
  });

  it("returns false for a time far in the future", () => {
    expect(hasExpired("2099-01-01T00:00:00Z")).toBe(false);
  });

  it("returns true when the token expired one second ago", () => {
    const past = new Date(Date.now() - 1000).toISOString();
    expect(hasExpired(past)).toBe(true);
  });

  it("returns false when the token expires one hour from now", () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect(hasExpired(future)).toBe(false);
  });
});
