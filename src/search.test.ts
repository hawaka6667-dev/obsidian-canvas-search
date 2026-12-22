import { describe, expect, it } from "vitest";
import { DEFAULT_SEARCH_OPTIONS, createSearchExpression, findMatches } from "./search";
import { isSearchShortcut } from "./search";
import { compareVersions } from "./version";
import { normalizeSettings } from "./settings-data";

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

  it("honors a global result cap", () => {
    expect(findMatches("alpha", [target], DEFAULT_SEARCH_OPTIONS, 2)).toHaveLength(2);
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

describe("compareVersions", () => {
  it("orders semantic versions numerically", () => {
    expect(compareVersions("1.0.10", "1.0.2")).toBeGreaterThan(0);
    expect(compareVersions("v2.0.0", "1.99.99")).toBeGreaterThan(0);
    expect(compareVersions("1.0.1", "1.0.1")).toBe(0);
  });

  describe("search shortcut", () => {
    it("accepts Ctrl/Cmd+F without extra modifiers", () => {
      expect(
        isSearchShortcut({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "f" } as KeyboardEvent),
      ).toBe(true);
      expect(
        isSearchShortcut({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, key: "F" } as KeyboardEvent),
      ).toBe(true);
    });

    it("rejects unrelated and modified chords", () => {
      expect(
        isSearchShortcut({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, key: "f" } as KeyboardEvent),
      ).toBe(false);
      expect(
        isSearchShortcut({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: "f" } as KeyboardEvent),
      ).toBe(false);
    });
  });
});

describe("large search input", () => {
  it("finds matches without truncating the result set", () => {
    const targets = Array.from({ length: 2000 }, (_, index) => ({
      id: String(index),
      kind: "node" as const,
      label: `Node ${index}`,
      text: "alpha beta",
    }));
    expect(findMatches("alpha", targets, DEFAULT_SEARCH_OPTIONS)).toHaveLength(2000);
  });
});

describe("settings validation", () => {
  it("repairs dangerous persisted batch sizes", () => {
    expect(normalizeSettings({ searchBatchSize: 0 }).searchBatchSize).toBe(5);
    expect(normalizeSettings({ searchBatchSize: -10 }).searchBatchSize).toBe(5);
    expect(normalizeSettings({ maxMatches: -1 }).maxMatches).toBe(100);
    expect(
      normalizeSettings({ searchBatchSize: Number.POSITIVE_INFINITY }).searchBatchSize,
    ).toBe(20);
  });
});
