import { describe, it, expect } from "vitest";
import { newName } from "./main";

describe("newName", () => {
  it("produces a string starting with the given prefix", () => {
    const name = newName("securefix-");
    expect(name.startsWith("securefix-")).toBe(true);
  });

  it("produces a name of exactly 50 characters", () => {
    // prefix(10) + timestamp(14) + hyphen(1) + random(25) = 50
    const name = newName("securefix-");
    expect(name.length).toBe(50);
  });

  it("throws when prefix exceeds 30 characters", () => {
    expect(() => newName("a".repeat(31))).toThrow();
  });

  it("accepts a prefix of exactly 30 characters", () => {
    expect(() => newName("a".repeat(30))).not.toThrow();
  });

  it("produces unique names on consecutive calls", () => {
    const names = new Set(Array.from({ length: 20 }, () => newName("test-")));
    expect(names.size).toBe(20);
  });

  it("works with an empty prefix", () => {
    const name = newName("");
    expect(name.length).toBe(50);
  });
});
