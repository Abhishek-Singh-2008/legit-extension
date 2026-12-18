import { describe, it, expect, vi } from "vitest";
import * as F from "./fixtures/solutions";
import { FakeGitHub, offline, http } from "./fake-github";
import { settings, twoSum, TOKEN, saveSettingsToStorage } from "./helpers";
import { processSubmission } from "@/background/sync-pipeline";
import { loadSyncHistory, loadSyncStats, loadPendingRetry, loadSettings } from "@/storage/storage";

vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });

const notifications = () =>
  (chrome.notifications.create as unknown as { mock: { calls: Array<[{ title: string; message: string }]> } }).mock.calls.map(
    (c) => c[0]
  );

/** Move the clock forward so history de-dup windows don't merge separate events. */
const later = () => vi.setSystemTime(Date.now() + 5 * 60_000);

describe("1. duplicates & concurrency", () => {
  it("5 concurrent detections of the same submission → one GitHub write, one history record", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => processSubmission(twoSum(), { client: gh }))
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(gh.commits.filter((c) => !c.path.endsWith("README.md"))).toHaveLength(1);
    expect(gh.solutionPaths()).toHaveLength(1);
    const history = await loadSyncHistory();
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe("success");
  });

  it("concurrent editor-code vs GraphQL-code (whitespace differs) → still one file", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    await Promise.all([
      processSubmission(twoSum(F.PY_TWO_SUM_HASH), { client: gh }),
      processSubmission(twoSum(F.PY_TWO_SUM_HASH.replace(/\n/g, "\r\n") + "\n"), { client: gh }),
    ]);
    expect(gh.solutionPaths()).toHaveLength(1);
  });

  it("re-detecting an already-synced solution (refresh, revisit, new session) adds no history rows", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    await processSubmission(twoSum(), { client: gh });
    for (let i = 0; i < 3; i++) {
      later();
      const r = await processSubmission(twoSum(), { client: gh });
      expect(r.status).toBe("duplicate");
    }
    expect(await loadSyncHistory()).toHaveLength(1);
    expect(notifications().at(-1)?.title).toBe("Already synced");
  });

  it("duplicate detection survives a service-worker restart (fresh module state)", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    await processSubmission(twoSum(), { client: gh });
    vi.resetModules();
    const fresh = await import("@/background/sync-pipeline");
    later();
    const r = await fresh.processSubmission(twoSum(), { client: gh });
    expect(r.status).toBe("duplicate");
    expect(gh.solutionPaths()).toHaveLength(1);
  });

  it("with history cleared, a duplicate is recorded once as 'duplicate'", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    gh.seed("algorithms/hash-table/two-sum/solution.py", F.PY_TWO_SUM_HASH);
    await processSubmission(twoSum(), { client: gh });
    later();
    await processSubmission(twoSum(), { client: gh });
    const h = await loadSyncHistory();
    expect(h).toHaveLength(1);
    expect(h[0].status).toBe("duplicate");
  });
});

describe("2/3/9. history reflects updates vs new approaches", () => {
  it("comment-only → 'updated' (cosmetic); new approach → 'success' v2", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    await processSubmission(twoSum(F.PY_TWO_SUM_HASH), { client: gh });
    later();
    await processSubmission(twoSum(F.PY_TWO_SUM_HASH_COMMENTED), { client: gh });
    later();
    await processSubmission(twoSum(F.PY_TWO_SUM_BRUTE), { client: gh });

    const [approach2, update, first] = await loadSyncHistory();
    expect(first).toMatchObject({ status: "success", version: 1 });
    expect(update).toMatchObject({ status: "updated", changeKind: "cosmetic", filePath: first.filePath });
    expect(approach2).toMatchObject({ status: "success", version: 2 });
    expect(approach2.filePath).toMatch(/solution_2\.py$/);
    expect(notifications().map((n) => n.title)).toEqual([
      "Synced to GitHub ✓",
      "Solution updated ✓",
      "Synced to GitHub ✓",
    ]);
  });

  it("two different approaches submitted within seconds both get a history row", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    await processSubmission(twoSum(F.PY_TWO_SUM_HASH), { client: gh });
    await processSubmission(twoSum(F.PY_TWO_SUM_BRUTE), { client: gh });
    expect((await loadSyncHistory()).filter((r) => r.status === "success")).toHaveLength(2);
  });

  it("dashboard counts match the solution files actually on GitHub", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    const steps = [
      twoSum(F.PY_TWO_SUM_HASH),
      twoSum(F.PY_TWO_SUM_HASH), // duplicate
      twoSum(F.PY_TWO_SUM_HASH_COMMENTED), // update
      twoSum(F.PY_TWO_SUM_BRUTE), // approach 2
      twoSum(F.JAVA_TWO_SUM_HASH, { language: "Java" }),
      twoSum(F.CPP_REVERSE_LIST_ITER, {
        slug: "reverse-linked-list", title: "Reverse Linked List", language: "C++", topicTags: ["linked-list"],
      }),
    ];
    for (const s of steps) {
      later();
      await processSubmission(s, { client: gh });
    }
    gh.fail({ op: "getTree", error: offline });
    gh.fail({ op: "getFile", path: /.*/, error: offline, times: 99 });
    later();
    await processSubmission(twoSum(F.PY_FIB_DP, { slug: "fibonacci-number", title: "Fibonacci" }), { client: gh });

    const stats = await loadSyncStats();
    expect(stats.solutions).toBe(gh.solutionPaths().length);
    expect(stats.solutions).toBe(4);
    expect(stats.updated).toBe(1);
    expect(stats.failed).toBe(1);
    expect(stats.byDifficulty.Easy).toBe(4);
    expect(stats.byLanguage).toEqual({ Python3: 2, Java: 1, "C++": 1 });
  });
});

describe("8. failure recovery & honest reporting", () => {
  it("offline → 'failed' (never success), retryable; retry later succeeds and resolves the record", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: offline });
    gh.fail({ op: "getFile", path: /.*/, error: offline, times: 99 });

    const r = await processSubmission(twoSum(), { client: gh });
    expect(r.ok).toBe(false);
    const [failed] = await loadSyncHistory();
    expect(failed).toMatchObject({ status: "failed", retryable: true });
    expect((await loadSettings()).lastSync?.status).toBe("failed");
    expect(notifications().at(-1)?.title).toBe("GitHub sync failed");
    expect(await loadPendingRetry(failed.id)).not.toBeNull();

    gh.failures = [];
    later();
    const pending = (await loadPendingRetry(failed.id))!;
    const r2 = await processSubmission(pending, { client: gh, retryOf: failed.id });
    expect(r2.status).toBe("success");
    const history = await loadSyncHistory();
    expect(history).toHaveLength(2);
    expect(history.find((h) => h.id === failed.id)).toMatchObject({ status: "failed", resolved: true, retryable: false });
    expect(await loadPendingRetry(failed.id)).toBeNull();
    expect(gh.solutionPaths()).toHaveLength(1);
  });

  it("retrying twice after success does not create a duplicate file", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: http(503) , times: 3});
    gh.fail({ op: "getFile", path: /.*/, error: http(503), times: 99 });
    await processSubmission(twoSum(), { client: gh });
    const [failed] = await loadSyncHistory();
    const pending = (await loadPendingRetry(failed.id))!;
    gh.failures = [];
    await processSubmission(pending, { client: gh, retryOf: failed.id });
    await processSubmission(pending, { client: gh, retryOf: failed.id });
    expect(gh.solutionPaths()).toHaveLength(1);
  });

  it("a failed retry updates the original record instead of adding another", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: offline, times: 99 });
    gh.fail({ op: "getFile", path: /.*/, error: offline, times: 999 });
    await processSubmission(twoSum(), { client: gh });
    const [failed] = await loadSyncHistory();
    later();
    await processSubmission((await loadPendingRetry(failed.id))!, { client: gh, retryOf: failed.id });
    expect(await loadSyncHistory()).toHaveLength(1);
  });

  it("solution saved but README failed → success with a visible warning", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    gh.fail({ op: "createFile", path: /README\.md$/, error: http(500), times: 9 });
    const r = await processSubmission(twoSum(), { client: gh });
    expect(r.status).toBe("success");
    const [rec] = await loadSyncHistory();
    expect(rec.errorMessage).toMatch(/README not updated/);
  });

  it("expired token (401) → 'auth' record, credentials cleared, clear notification", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    gh.fail({ op: "getTree", error: http(401, "Bad credentials") });
    const r = await processSubmission(twoSum(), { client: gh });
    expect(r.status).toBe("auth");
    expect((await loadSettings()).githubToken).toBeUndefined();
    expect(notifications().at(-1)?.title).toBe("GitHub authentication expired");
  });
});

describe("guards & settings", () => {
  it("no token → 'auth', nothing pushed", async () => {
    await saveSettingsToStorage(settings({ githubToken: undefined }));
    const gh = new FakeGitHub();
    expect((await processSubmission(twoSum(), { client: gh })).status).toBe("auth");
    expect(gh.calls).toHaveLength(0);
  });

  it("autoSync off → 'skipped', nothing pushed", async () => {
    await saveSettingsToStorage(settings({ autoSync: false }));
    const gh = new FakeGitHub();
    expect((await processSubmission(twoSum(), { client: gh })).status).toBe("skipped");
    expect(gh.calls).toHaveLength(0);
  });

  it("notifications toggle off → no notifications", async () => {
    await saveSettingsToStorage(settings({ notifications: false }));
    await processSubmission(twoSum(), { client: new FakeGitHub() });
    expect(notifications()).toHaveLength(0);
  });

  it("empty code → 'failed', not retryable, nothing pushed", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    const r = await processSubmission(twoSum("  "), { client: gh });
    expect(r.status).toBe("failed");
    expect((await loadSyncHistory())[0].retryable).toBeFalsy();
    expect(gh.calls).toHaveLength(0);
  });
});

describe("7. token safety", () => {
  it("token never appears in history, notifications, last-sync or the retry queue", async () => {
    await saveSettingsToStorage(settings());
    const gh = new FakeGitHub();
    await processSubmission(twoSum(), { client: gh });
    gh.fail({ op: "getTree", error: http(500, "server error"), times: 9 });
    gh.fail({ op: "getFile", path: /.*/, error: http(500), times: 99 });
    later();
    await processSubmission(twoSum(F.PY_TWO_SUM_BRUTE), { client: gh });

    const all = await chrome.storage.local.get(null);
    const { extensionSettings, ...rest } = all as Record<string, { githubToken?: string; lastSync?: unknown }>;
    expect(JSON.stringify(rest)).not.toContain(TOKEN);
    expect(JSON.stringify(extensionSettings.lastSync)).not.toContain(TOKEN);
    expect(JSON.stringify(notifications())).not.toContain(TOKEN);
  });
});
