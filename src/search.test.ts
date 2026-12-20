import { describe, expect, it } from "vitest";
import { DEFAULT_SEARCH_OPTIONS, createSearchExpression, findMatches } from "./search";

describe("findMatches", () => {
  const target = {
    id: "node-1",
    kind: "node" as const,
    label: "A node",
    text: "Alpha alpha ALPHA",
  };

  it("finds every case-insensitive literal occurrence", () => {
    expect(findMatches("alpha", [target], DEFAULT_SEARCH_OPTIONS)).toHaveLength(3);
  });

  it("respects case sensitivity", () => {
    expect(
      findMatches("alpha", [target], {
        ...DEFAULT_SEARCH_OPTIONS,
        caseSensitive: true,
      }),
    ).toHaveLength(1);
  });

  it("supports regular expressions and ignores zero-width matches", () => {
    expect(
      findMatches("^|Alpha", [target], {
        ...DEFAULT_SEARCH_OPTIONS,
        regex: true,
      }),
    ).toHaveLength(2);
  });

  it("treats punctuation as literal outside regex mode", () => {
    const punctuation = { ...target, text: "value [x] + value" };
    expect(findMatches("[x] +", [punctuation], DEFAULT_SEARCH_OPTIONS)).toHaveLength(1);
  });
});

describe("createSearchExpression", () => {
  it("surfaces invalid regular expressions", () => {
    expect(() => createSearchExpression("[", { caseSensitive: false, regex: true })).toThrow();
  });
});
