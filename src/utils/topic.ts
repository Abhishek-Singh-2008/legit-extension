// ─── Topic Categorization ────────────────────────────────────────────────────
// Maps a problem's LeetCode topic tags to ONE folder name, so solutions are
// grouped section-wise (linked-list/, searching/, sorting/, string/, array/ ...).
//
// LeetCode attaches several tags to most problems and "Array" is on almost all
// of them, so the first tag alone would put nearly everything in array/.
// Instead the most specific topic wins, in the priority order below.

const TOPIC_GROUPS: ReadonlyArray<{ folder: string; tags: readonly string[] }> = [
  { folder: "database", tags: ["database"] },
  { folder: "shell", tags: ["shell"] },
  { folder: "concurrency", tags: ["concurrency"] },
  { folder: "linked-list", tags: ["linked-list", "doubly-linked-list"] },
  { folder: "trie", tags: ["trie"] },
  {
    folder: "graph",
    tags: [
      "graph",
      "topological-sort",
      "shortest-path",
      "union-find",
      "minimum-spanning-tree",
      "eulerian-circuit",
      "strongly-connected-component",
      "biconnected-component",
    ],
  },
  {
    folder: "tree",
    tags: ["tree", "binary-tree", "binary-search-tree", "segment-tree", "binary-indexed-tree"],
  },
  { folder: "heap", tags: ["heap-priority-queue"] },
  { folder: "stack-queue", tags: ["stack", "monotonic-stack", "queue", "monotonic-queue"] },
  { folder: "backtracking", tags: ["backtracking"] },
  { folder: "dynamic-programming", tags: ["dynamic-programming", "memoization"] },
  { folder: "greedy", tags: ["greedy"] },
  { folder: "bit-manipulation", tags: ["bit-manipulation", "bitmask"] },
  { folder: "searching", tags: ["binary-search"] },
  { folder: "sliding-window", tags: ["sliding-window"] },
  { folder: "two-pointers", tags: ["two-pointers"] },
  {
    folder: "sorting",
    tags: ["sorting", "merge-sort", "counting-sort", "bucket-sort", "radix-sort", "quickselect"],
  },
  { folder: "recursion", tags: ["recursion", "divide-and-conquer"] },
  { folder: "hash-table", tags: ["hash-table"] },
  { folder: "string", tags: ["string", "string-matching", "rolling-hash", "hash-function"] },
  { folder: "matrix", tags: ["matrix"] },
  { folder: "graph", tags: ["depth-first-search", "breadth-first-search"] },
  { folder: "prefix-sum", tags: ["prefix-sum"] },
  {
    folder: "math",
    tags: ["math", "number-theory", "combinatorics", "geometry", "probability-and-statistics"],
  },
  { folder: "simulation", tags: ["simulation"] },
  { folder: "design", tags: ["design"] },
  { folder: "array", tags: ["array"] },
];

export const UNCATEGORIZED_TOPIC = "uncategorized";

function toSlug(tag: string): string {
  return tag
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Pick the folder for a problem from its topic tags (names or slugs).
 * Unknown tags fall back to the first tag's slug; no tags → "uncategorized".
 */
export function resolveTopicFolder(topicTags: readonly string[] | undefined): string {
  const slugs = (topicTags ?? []).map(toSlug).filter(Boolean);
  if (slugs.length === 0) return UNCATEGORIZED_TOPIC;

  for (const group of TOPIC_GROUPS) {
    if (group.tags.some((t) => slugs.includes(t))) return group.folder;
  }
  return slugs[0];
}
