import { describe, it, expect, vi } from "vitest";
import * as F from "./fixtures/solutions";
import { FakeGitHub, timeout, offline, http } from "./fake-github";
import { settings, twoSum, TOKEN } from "./helpers";
import { pushSubmissionToGitHub } from "@/github/github-push";
import { AuthExpiredError, GitHubApiError, NetworkError } from "@/utils/errors";

vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });

const P = "algorithms/hash-table/two-sum/solution.py";
const P2 = "algorithms/hash-table/two-sum/solution_2.py";
const README = "algorithms/hash-table/two-sum/README.md";

async function push(gh: FakeGitHub, sub = twoSum(), s = settings()) {
  return pushSubmissionToGitHub(sub, TOKEN, s, gh);
}

describe("1. duplicate detection & idempotency", () => {
  it("first accepted submission creates solution + README in the topic folder", async () => {
    const gh = new FakeGitHub();
    const r = await push(gh);
    expect(r.outcome).toBe("created");
    expect(r.solutionPath).toBe(P);
    expect(gh.files.get(P)?.content).toBe(F.PY_TWO_SUM_HASH);
    expect(gh.files.get(README)?.content).toContain("**Topics:** `Array` `Hash Table`");
  });

  it("the exact same solution submitted again writes nothing", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const writes = gh.writes;
    for (let i = 0; i < 3; i++) {
      const r = await push(gh);
      expect(r.outcome).toBe("duplicate");
      expect(r.solutionPath).toBe(P);
    }
    expect(gh.writes).toBe(writes);
    expect(gh.solutionPaths()).toEqual([P]);
  });

  it("only line-ending / trailing whitespace differences are still a duplicate", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH.replace(/\n/g, "\r\n") + "\n\n"));
    expect(r.outcome).toBe("duplicate");
  });

  it("works with no local memory at all (fresh service worker): GitHub is the source of truth", async () => {
    const gh = new FakeGitHub();
    gh.seed(P, F.PY_TWO_SUM_HASH);
    expect((await push(gh)).outcome).toBe("duplicate");
    expect(gh.writes).toBe(0);
  });
});

describe("2. comment-only changes update the existing file", () => {
  it.each([
    ["add comments", F.PY_TWO_SUM_HASH, F.PY_TWO_SUM_HASH_COMMENTED],
    ["remove comments", F.PY_TWO_SUM_HASH_COMMENTED, F.PY_TWO_SUM_HASH],
    [
      "edit a comment",
      F.PY_TWO_SUM_HASH_COMMENTED,
      F.PY_TWO_SUM_HASH_COMMENTED.replace("# value -> index", "# remember where each value was"),
    ],
  ])("%s → same path, new content on GitHub, no new file", async (_n, before, after) => {
    const gh = new FakeGitHub();
    await push(gh, twoSum(before));
    const r = await push(gh, twoSum(after));
    expect(r.outcome).toBe("updated");
    expect(r.changeKind).toBe("cosmetic");
    expect(r.solutionPath).toBe(P);
    expect(gh.files.get(P)?.content).toBe(after);
    expect(gh.solutionPaths()).toEqual([P]);
    expect(gh.commits.filter((c) => c.path === P).at(-1)?.message).toMatch(/comments\/formatting/);
  });

  it("README keeps a single section for the file after an update", async () => {
    const gh = new FakeGitHub();
    await push(gh, twoSum(F.PY_TWO_SUM_HASH));
    await push(gh, twoSum(F.PY_TWO_SUM_HASH_COMMENTED));
    const readme = gh.files.get(README)!.content;
    expect(readme.match(/`solution\.py`\)/g)?.length).toBe(1);
  });
});

describe("3. different approach → separate file, original preserved", () => {
  it("brute force after hash map becomes solution_2.py", async () => {
    const gh = new FakeGitHub();
    await push(gh, twoSum(F.PY_TWO_SUM_HASH));
    const r = await push(gh, twoSum(F.PY_TWO_SUM_BRUTE));
    expect(r.outcome).toBe("created");
    expect(r.version).toBe(2);
    expect(r.solutionPath).toBe(P2);
    expect(gh.files.get(P)?.content).toBe(F.PY_TWO_SUM_HASH);
    expect(gh.files.get(P2)?.content).toBe(F.PY_TWO_SUM_BRUTE);
    const readme = gh.files.get(README)!.content;
    expect(readme).toContain("`solution.py`");
    expect(readme).toContain("`solution_2.py`");
    expect(gh.commits.find((c) => c.path === P2)?.message).toMatch(/v2 approach/);
  });

  it("third approach gets solution_3; editing approach 2 updates solution_2 only", async () => {
    const gh = new FakeGitHub();
    await push(gh, twoSum(F.PY_TWO_SUM_HASH));
    await push(gh, twoSum(F.PY_TWO_SUM_BRUTE));
    const r3 = await push(gh, twoSum(F.PY_TWO_SUM_SORT_TWO_POINTERS));
    expect(r3.solutionPath).toBe("algorithms/hash-table/two-sum/solution_3.py");

    const edited = F.PY_TWO_SUM_BRUTE.replace("n = len(nums)", "n = len(nums)  # size");
    const r = await push(gh, twoSum(edited));
    expect(r.outcome).toBe("updated");
    expect(r.solutionPath).toBe(P2);
    expect(gh.files.get(P)?.content).toBe(F.PY_TWO_SUM_HASH);
    expect(gh.solutionPaths()).toHaveLength(3);
  });

  it("re-submitting an older approach is recognised as a duplicate of that approach", async () => {
    const gh = new FakeGitHub();
    await push(gh, twoSum(F.PY_TWO_SUM_HASH));
    await push(gh, twoSum(F.PY_TWO_SUM_BRUTE));
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH));
    expect(r.outcome).toBe("duplicate");
    expect(r.solutionPath).toBe(P);
  });
});

describe("4. same approach, modified implementation → update in place", () => {
  it.each([
    ["renamed variables", F.PY_TWO_SUM_HASH_RENAMED],
    ["reformatted", F.PY_TWO_SUM_HASH_REFORMATTED],
    ["minor improvement", F.PY_TWO_SUM_HASH_MINOR],
  ])("%s", async (_n, code) => {
    const gh = new FakeGitHub();
    await push(gh, twoSum(F.PY_TWO_SUM_HASH));
    const r = await push(gh, twoSum(code));
    expect(r.outcome).toBe("updated");
    expect(r.solutionPath).toBe(P);
    expect(gh.files.get(P)?.content).toBe(code);
    expect(gh.solutionPaths()).toEqual([P]);
  });
});

describe("5/6. file integrity, languages and problems", () => {
  it("another language for the same problem is stored separately in the same folder", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const r = await push(gh, twoSum(F.JAVA_TWO_SUM_HASH, { language: "Java" }));
    expect(r.outcome).toBe("created");
    expect(r.solutionPath).toBe("algorithms/hash-table/two-sum/solution.java");
    expect(gh.solutionPaths()).toHaveLength(2);
  });

  it("a different problem with similar code is not a duplicate", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH, { slug: "two-sum-ii", title: "Two Sum II" }));
    expect(r.outcome).toBe("created");
    expect(r.solutionPath).toBe("algorithms/hash-table/two-sum-ii/solution.py");
  });

  it("a problem whose slug starts with another's slug is kept apart", async () => {
    const gh = new FakeGitHub();
    gh.seed("algorithms/hash-table/two-sum-ii/solution.py", F.PY_TWO_SUM_HASH);
    const r = await push(gh);
    expect(r.solutionPath).toBe(P);
  });

  it("empty code is rejected before touching GitHub", async () => {
    const gh = new FakeGitHub();
    await expect(push(gh, twoSum("   "))).rejects.toThrow();
    expect(gh.calls).toHaveLength(0);
  });

  it("uses the configured branch / repository settings (missing → configuration error)", async () => {
    const gh = new FakeGitHub();
    await expect(push(gh, twoSum(), settings({ githubBranch: undefined }))).rejects.toThrow(/not configured/);
  });
});

describe("topic-wise folders", () => {
  it("problem already in the old flat layout is reused, not duplicated in a topic folder", async () => {
    const gh = new FakeGitHub();
    gh.seed("algorithms/two-sum/solution.py", F.PY_TWO_SUM_HASH);
    gh.seed("algorithms/two-sum/README.md", "# Two Sum");
    expect((await push(gh)).outcome).toBe("duplicate");
    const r = await push(gh, twoSum(F.PY_TWO_SUM_BRUTE));
    expect(r.solutionPath).toBe("algorithms/two-sum/solution_2.py");
    expect([...gh.files.keys()].some((p) => p.includes("hash-table"))).toBe(false);
  });

  it("if topic tags fail to load, the problem's existing topic folder is still found", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH, { topicTags: [] }));
    expect(r.outcome).toBe("duplicate");
    expect(gh.solutionPaths()).toEqual([P]);
  });

  it("LeetCode re-tagging a problem does not move or duplicate it", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const r = await push(gh, twoSum(F.PY_TWO_SUM_BRUTE, { topicTags: ["array", "two-pointers"] }));
    expect(r.solutionPath).toBe(P2);
  });

  it("a new language for a problem already in a topic folder joins that folder", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    const r = await push(gh, twoSum(F.JAVA_TWO_SUM_HASH, { language: "Java", topicTags: [] }));
    expect(r.solutionPath).toBe("algorithms/hash-table/two-sum/solution.java");
  });

  it("new problem without tags goes to uncategorized/", async () => {
    const gh = new FakeGitHub();
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH, { topicTags: [] }));
    expect(r.solutionPath).toBe("algorithms/uncategorized/two-sum/solution.py");
  });

  it.each([
    ["linked-list", ["linked-list", "recursion"], "reverse-linked-list"],
    ["searching", ["array", "binary-search"], "binary-search"],
    ["sorting", ["array", "sorting"], "sort-an-array"],
    ["string", ["string"], "reverse-words"],
    ["array", ["array"], "running-sum"],
  ])("tags → %s/ folder", async (folder, tags, slug) => {
    const gh = new FakeGitHub();
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH, { slug, topicTags: tags as string[] }));
    expect(r.solutionPath).toBe(`algorithms/${folder}/${slug}/solution.py`);
  });

  it("{slug}/{language} layout keeps per-language folders and still dedupes", async () => {
    const gh = new FakeGitHub();
    const s = settings({ folderFormat: "{slug}/{language}" });
    const r1 = await push(gh, twoSum(), s);
    expect(r1.solutionPath).toBe("algorithms/two-sum/python3/solution.py");
    expect((await push(gh, twoSum(), s)).outcome).toBe("duplicate");
    const r3 = await push(gh, twoSum(F.JAVA_TWO_SUM_HASH, { language: "Java" }), s);
    expect(r3.solutionPath).toBe("algorithms/two-sum/java/solution.java");
  });
});

describe("8. failure recovery", () => {
  it("timeout AFTER GitHub committed: retry sees the content, no second commit, no duplicate file", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "createFile", path: P, error: timeout, commitThenFail: true });
    const r = await push(gh);
    expect(r.outcome).toBe("created");
    expect(gh.commits.filter((c) => c.path === P)).toHaveLength(1);
    expect(gh.solutionPaths()).toEqual([P]);
  });

  it("timeout BEFORE commit: retried once and committed exactly once", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "createFile", path: P, error: timeout });
    await push(gh);
    expect(gh.commits.filter((c) => c.path === P)).toHaveLength(1);
  });

  it("409 conflict on update is retried with a fresh SHA", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    gh.fail({ op: "updateFile", path: P, error: http(409, "conflict") });
    const r = await push(gh, twoSum(F.PY_TWO_SUM_HASH_COMMENTED));
    expect(r.outcome).toBe("updated");
    expect(gh.files.get(P)?.content).toBe(F.PY_TWO_SUM_HASH_COMMENTED);
  });

  it("offline: fails with NetworkError and writes nothing", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: offline });
    gh.fail({ op: "getFile", path: /.*/, error: offline, times: 99 });
    await expect(push(gh)).rejects.toBeInstanceOf(NetworkError);
    expect(gh.writes).toBe(0);
  });

  it("README failure after the solution is committed is reported, not hidden as a total failure", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "createFile", path: README, error: http(500, "boom"), times: 3 });
    const r = await push(gh);
    expect(r.outcome).toBe("created");
    expect(r.readmeError).toBeTruthy();
    expect(gh.files.get(P)?.content).toBe(F.PY_TWO_SUM_HASH);
  });

  it("failure while comparing an existing approach aborts instead of guessing (no overwrite)", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    gh.fail({ op: "getFile", path: P, error: http(500, "boom"), times: 99 });
    await expect(push(gh, twoSum(F.PY_TWO_SUM_HASH_COMMENTED))).rejects.toBeInstanceOf(GitHubApiError);
    expect(gh.files.get(P)?.content).toBe(F.PY_TWO_SUM_HASH);
  });

  it("tree listing unavailable → falls back to probing and still dedupes", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    gh.fail({ op: "getTree", error: http(500), times: 99 });
    expect((await push(gh)).outcome).toBe("duplicate");
    expect((await push(gh, twoSum(F.PY_TWO_SUM_BRUTE))).solutionPath).toBe(P2);
  });

  it("truncated tree (huge repo) → probing fallback", async () => {
    const gh = new FakeGitHub();
    await push(gh);
    gh.truncatedTree = true;
    expect((await push(gh)).outcome).toBe("duplicate");
  });

  it("empty repository (409 on tree) still works", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: http(409, "Git Repository is empty.") });
    expect((await push(gh)).outcome).toBe("created");
  });
});

describe("7. authentication & permissions", () => {
  it("401 → AuthExpiredError", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: http(401, "Bad credentials") });
    await expect(push(gh)).rejects.toBeInstanceOf(AuthExpiredError);
  });

  it("403 without write permission → clear error, nothing written", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "createFile", error: http(403, "Resource not accessible by personal access token"), times: 9 });
    const err = await push(gh).catch((e) => e);
    expect(err).toBeInstanceOf(GitHubApiError);
    expect((err as GitHubApiError).userMessage).toMatch(/permission/i);
    expect(gh.writes).toBe(0);
  });

  it("wrong branch (404) → clear error", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: http(404, "Not Found") });
    const err = await push(gh).catch((e) => e);
    expect((err as GitHubApiError).userMessage).toMatch(/not found/i);
  });

  it("rate limit (403 + rate limit) is classified as retryable", () => {
    expect(new GitHubApiError(403, "rate limit exceeded").isRetryable).toBe(true);
    expect(new GitHubApiError(429).isRetryable).toBe(true);
    expect(new GitHubApiError(403, "forbidden").isRetryable).toBe(false);
  });

  it("error messages never contain the token", async () => {
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: http(401, "Bad credentials") });
    const err = await push(gh).catch((e) => e);
    expect(JSON.stringify({ m: err.message, u: err.userMessage })).not.toContain(TOKEN);
  });
});
