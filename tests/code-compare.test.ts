import { describe, it, expect } from "vitest";
import * as F from "./fixtures/solutions";
import { classifyChange, logicFingerprint } from "@/utils/code-compare";

describe("comment-only / formatting changes are 'cosmetic'", () => {
  it.each([
    ["python: single-line, inline and docstring comments", F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_HASH_COMMENTED, "Python3"],
    ["python: removing comments", F.PY_TWO_SUM_HASH_COMMENTED, F.PY_TWO_SUM_HASH, "Python3"],
    ["java: block, javadoc and line comments", F.JAVA_TWO_SUM_HASH, F.JAVA_TWO_SUM_HASH_COMMENTED, "Java"],
    [
      "python: editing an existing comment",
      F.PY_TWO_SUM_HASH_COMMENTED,
      F.PY_TWO_SUM_HASH_COMMENTED.replace("# value -> index", "# maps each value to where we saw it"),
      "Python3",
    ],
    [
      "java: comment reformatting + blank lines + indentation",
      F.JAVA_TWO_SUM_HASH,
      F.JAVA_TWO_SUM_HASH.replace(/ {4}/g, "  ").replace("{\n", "{\n\n   // note\n"),
      "Java",
    ],
    ["C++: trailing whitespace / CRLF", F.CPP_REVERSE_LIST_ITER, F.CPP_REVERSE_LIST_ITER.replace(/\n/g, "  \r\n"), "C++"],
    ["SQL: -- and /* */ comments", "SELECT name FROM t WHERE id = 1;", "-- pick\nSELECT name /* col */ FROM t\nWHERE id = 1;", "MySQL"],
  ])("%s", (_n, a, b, lang) => {
    expect(classifyChange(a, b, lang)).toBe("cosmetic");
  });

  it("identical text is 'identical'", () => {
    expect(classifyChange(F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_HASH + "\n\n", "Python3")).toBe("identical");
  });
});

describe("same approach, modified implementation is 'same-approach'", () => {
  it.each([
    ["python: variable renames", F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_HASH_RENAMED, "Python3"],
    ["python: reformatted (2-space, one-line if)", F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_HASH_REFORMATTED, "Python3"],
    ["python: minor improvement (extract variable)", F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_HASH_MINOR, "Python3"],
    ["java: reordered / extracted statements", F.JAVA_TWO_SUM_HASH, F.JAVA_TWO_SUM_HASH_REORDERED, "Java"],
    ["C++: renamed + reformatted", F.CPP_REVERSE_LIST_ITER, F.CPP_REVERSE_LIST_ITER_RENAMED_REFORMATTED, "C++"],
  ])("%s", (_n, a, b, lang) => {
    expect(classifyChange(a, b, lang)).toBe("same-approach");
  });
});

describe("genuinely different approaches are 'different'", () => {
  it.each([
    ["brute force → hash map (python)", F.PY_TWO_SUM_BRUTE, F.PY_TWO_SUM_HASH, "Python3"],
    ["brute force → hash map (java)", F.JAVA_TWO_SUM_BRUTE, F.JAVA_TWO_SUM_HASH, "Java"],
    ["hash map → sorting + two pointers", F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_SORT_TWO_POINTERS, "Python3"],
    ["recursion → dynamic programming", F.PY_FIB_RECURSION, F.PY_FIB_DP, "Python3"],
    ["BFS → DFS", F.PY_ISLANDS_BFS, F.PY_ISLANDS_DFS, "Python3"],
    ["iterative → recursive (C++)", F.CPP_REVERSE_LIST_ITER, F.CPP_REVERSE_LIST_RECURSIVE, "C++"],
  ])("%s", (_n, a, b, lang) => {
    expect(classifyChange(a, b, lang)).toBe("different");
  });
});

describe("comment stripping is safe", () => {
  it("does not treat // inside a string as a comment", () => {
    expect(classifyChange(F.JAVA_STRING_A, F.JAVA_STRING_B, "Java")).not.toBe("cosmetic");
  });
  it("python: dedenting a statement out of a loop is a logic change", () => {
    expect(logicFingerprint(F.PY_INDENT_A, "Python3")).not.toBe(logicFingerprint(F.PY_INDENT_B, "Python3"));
    expect(classifyChange(F.PY_INDENT_A, F.PY_INDENT_B, "Python3")).not.toBe("cosmetic");
  });
  it("python: # inside a string is not a comment", () => {
    expect(classifyChange('x = "#a"\n', 'x = "#b"\n', "Python3")).not.toBe("cosmetic");
  });
});
