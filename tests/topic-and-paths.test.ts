import { describe, it, expect } from "vitest";
import { resolveTopicFolder } from "@/utils/topic";
import { getFilePaths } from "@/github/github-repository";
import { languageToExtension } from "@/utils/slugify";
import { normalizeLanguageName } from "@/content/code-extractor";

describe("topic folder resolution", () => {
  it.each([
    [["linked-list", "recursion"], "linked-list"],
    [["array", "hash-table"], "hash-table"],
    [["array", "binary-search"], "searching"],
    [["array", "sorting"], "sorting"],
    [["string"], "string"],
    [["array"], "array"],
    [["array", "dynamic-programming"], "dynamic-programming"],
    [["array", "depth-first-search", "breadth-first-search", "union-find", "matrix"], "graph"],
    [["tree", "depth-first-search", "binary-tree"], "tree"],
    [["Hash Table", "String"], "hash-table"], // tag names, not slugs
    [["some-future-tag"], "some-future-tag"],
    [[], "uncategorized"],
    [undefined, "uncategorized"],
  ])("%j → %s", (tags, folder) => {
    expect(resolveTopicFolder(tags as string[] | undefined)).toBe(folder);
  });
});

describe("file paths per folder format", () => {
  const sub = { slug: "two-sum", language: "Python3", difficulty: "Easy" as const, topicTags: ["array", "hash-table"] };
  it.each([
    ["{topic}/{slug}", 1, "algorithms/hash-table/two-sum/solution.py"],
    ["{topic}/{slug}", 2, "algorithms/hash-table/two-sum/solution_2.py"],
    ["{slug}", 1, "algorithms/two-sum/solution.py"],
    ["{difficulty}/{slug}", 1, "algorithms/easy/two-sum/solution.py"],
    ["{slug}/{language}", 1, "algorithms/two-sum/python3/solution.py"],
  ] as const)("%s v%d", (fmt, v, path) => {
    expect(getFilePaths(sub, "algorithms", fmt, v).solutionPath).toBe(path);
  });
  it("README sits next to the solution", () => {
    expect(getFilePaths(sub, "algorithms", "{topic}/{slug}").readmePath).toBe("algorithms/hash-table/two-sum/README.md");
  });
  it("empty base directory puts problems at the repo root", () => {
    expect(getFilePaths(sub, "", "{topic}/{slug}").solutionPath).toBe("hash-table/two-sum/solution.py");
  });
});

describe("language → file extension", () => {
  const expected: Record<string, string> = {
    python3: "py", python: "py", java: "java", cpp: "cpp", "c++": "cpp", c: "c", csharp: "cs",
    javascript: "js", typescript: "ts", golang: "go", rust: "rs", kotlin: "kt", swift: "swift",
    ruby: "rb", scala: "scala", php: "php", dart: "dart", racket: "rkt", erlang: "erl",
    elixir: "ex", mysql: "sql", mssql: "sql", oraclesql: "sql", postgresql: "sql", bash: "sh", pandas: "py",
  };
  it.each(Object.entries(expected))("LeetCode '%s' → .%s", (raw, ext) => {
    expect(languageToExtension(normalizeLanguageName(raw))).toBe(ext);
  });
  it("every language the extractor can produce has a real extension", () => {
    for (const raw of Object.keys(expected)) {
      expect(languageToExtension(normalizeLanguageName(raw))).not.toBe("txt");
    }
  });
});
