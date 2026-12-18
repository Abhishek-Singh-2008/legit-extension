// ─── Sync Pipeline ────────────────────────────────────────────────────────────
// Turns one accepted submission into at most one GitHub write + one history
// record + one notification. Shared by SUBMISSION_ACCEPTED and RETRY_SYNC.

import { logger } from "@/utils/logger";
import {
  loadSettings,
  loadAuthToken,
  clearAuthCredentials,
  recordSubmissionHash,
  updateLastSync,
  addSyncHistoryRecord,
  updateSyncHistoryRecord,
  findSyncedRecordForFile,
  savePendingRetry,
  deletePendingRetry,
} from "@/storage/storage";
import { pushSubmissionToGitHub, type PushResult } from "@/github/github-push";
import type { GitHubApiClient } from "@/github/github-api";
import { languageToExtension } from "@/utils/slugify";
import { sha256 } from "@/utils/hash";
import {
  getErrorMessage,
  ConfigurationError,
  AuthExpiredError,
  NetworkError,
  GitHubApiError,
} from "@/utils/errors";
import type { LeetCodeSubmission } from "@/types/leetcode";
import type { ExtensionSettings, SyncHistoryRecord, SyncStatus } from "@/types/settings";

export interface SyncResponse {
  ok: boolean;
  error?: string;
  status?: SyncStatus;
  filePath?: string;
}

export interface SyncOptions {
  /** History id of the failed record this run retries */
  retryOf?: string;
  /** Test seam: inject a fake GitHub client */
  client?: GitHubApiClient;
}

// ── Per-problem lock ─────────────────────────────────────────────────────────
// Two detections of the same problem+language (DOM mutation storms, editor vs
// GraphQL code differing by whitespace, a retry racing a resubmit…) run one
// after the other, so the second one sees the first one's file on GitHub.

const locks = new Map<string, Promise<unknown>>();

function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  locks.set(key, tail);
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return run;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function notify(settings: ExtensionSettings, title: string, message: string): void {
  if (settings.notifications === false) return;
  try {
    chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title, message });
  } catch (err) {
    logger.warn("[Notify] Could not show notification:", err);
  }
}

function repoOf(settings: ExtensionSettings): string | undefined {
  return settings.githubRepoOwner && settings.githubRepoName
    ? `${settings.githubRepoOwner}/${settings.githubRepoName}`
    : undefined;
}

function baseRecord(
  submission: LeetCodeSubmission,
  settings: ExtensionSettings
): Omit<SyncHistoryRecord, "id" | "status" | "timestamp"> {
  return {
    title: submission.title,
    slug: submission.slug,
    difficulty:
      submission.difficulty === "Unknown" ? undefined : (submission.difficulty as "Easy" | "Medium" | "Hard"),
    language: submission.language,
    repository: repoOf(settings),
    branch: settings.githubBranch,
  };
}

async function recordFailure(
  submission: LeetCodeSubmission,
  settings: ExtensionSettings,
  status: SyncStatus,
  errorMessage: string,
  retryOf: string | undefined,
  keepForRetry: boolean
): Promise<void> {
  const timestamp = new Date().toISOString();
  await updateLastSync({ title: submission.title, slug: submission.slug, timestamp, status, errorMessage });

  // A failed retry keeps using the original record instead of adding another
  if (retryOf) {
    await updateSyncHistoryRecord(retryOf, { errorMessage, timestamp, status });
    return;
  }

  const rec = await addSyncHistoryRecord({
    ...baseRecord(submission, settings),
    timestamp,
    status,
    errorMessage,
    retryable: keepForRetry || undefined,
  });
  if (keepForRetry) await savePendingRetry(rec.id, submission);
}

// ── Pipeline ─────────────────────────────────────────────────────────────────

export function processSubmission(
  submission: LeetCodeSubmission,
  options: SyncOptions = {}
): Promise<SyncResponse> {
  const key = `${submission.slug}:${languageToExtension(submission.language)}`;
  return withLock(key, () => runPipeline(submission, options));
}

async function runPipeline(submission: LeetCodeSubmission, options: SyncOptions): Promise<SyncResponse> {
  const { retryOf } = options;
  logger.info(`[LCSync] Processing ${submission.title} (${submission.language})${retryOf ? " [retry]" : ""}`);
  const settings = await loadSettings();

  // ── Guards ────────────────────────────────────────────────────────────────
  if (!submission.code || submission.code.trim().length === 0) {
    const errMsg = "Could not extract your submitted code.";
    notify(settings, "Code extraction failed", errMsg);
    await recordFailure(submission, settings, "failed", errMsg, retryOf, false);
    return { ok: false, error: errMsg, status: "failed" };
  }

  const token = await loadAuthToken();
  if (!token) {
    const errMsg = "GitHub authentication expired.";
    notify(settings, "GitHub authentication expired", "Please reconnect your GitHub account in Settings.");
    await recordFailure(submission, settings, "auth", errMsg, retryOf, true);
    return { ok: false, error: errMsg, status: "auth" };
  }

  if (!settings.githubRepoOwner || !settings.githubRepoName || !settings.githubBranch) {
    const errMsg = "GitHub repository is not configured.";
    notify(settings, "GitHub repository is not configured", "Open Settings and select a repository.");
    await recordFailure(submission, settings, "failed", errMsg, retryOf, true);
    return { ok: false, error: errMsg, status: "failed" };
  }

  // A manual retry is an explicit request, so it ignores the autoSync switch
  if (!settings.autoSync && !retryOf) {
    const timestamp = new Date().toISOString();
    await updateLastSync({
      title: submission.title,
      slug: submission.slug,
      timestamp,
      status: "skipped",
      errorMessage: "Auto Sync disabled.",
    });
    await addSyncHistoryRecord({
      ...baseRecord(submission, settings),
      timestamp,
      status: "skipped",
      errorMessage: "Auto Sync disabled.",
    });
    return { ok: true, status: "skipped" };
  }

  // ── Push ──────────────────────────────────────────────────────────────────
  let result: PushResult;
  try {
    result = await pushSubmissionToGitHub(submission, token, settings, options.client);
  } catch (err) {
    const msg = getErrorMessage(err);
    let status: SyncStatus = "failed";
    let notifyTitle = "GitHub sync failed";
    let notifyMsg = msg;

    if (err instanceof AuthExpiredError) {
      status = "auth";
      await clearAuthCredentials();
      notifyTitle = "GitHub authentication expired";
      notifyMsg = "Please reconnect your GitHub account in Settings.";
    } else if (err instanceof ConfigurationError) {
      notifyTitle = "GitHub repository is unavailable";
    } else if (err instanceof NetworkError) {
      notifyMsg = "GitHub sync failed — check your internet connection. You can retry from the dashboard.";
    } else if (err instanceof GitHubApiError && err.statusCode === 404) {
      notifyTitle = "Repository or branch unavailable";
    }

    logger.error(`[Push] Sync failed (${status}): ${msg}`);
    notify(settings, notifyTitle, notifyMsg);
    await recordFailure(submission, settings, status, msg, retryOf, true);
    return { ok: false, error: msg, status };
  }

  // ── Record the outcome ────────────────────────────────────────────────────
  const timestamp = new Date().toISOString();
  const status: SyncStatus =
    result.outcome === "created" ? "success" : result.outcome === "updated" ? "updated" : "duplicate";

  await recordSubmissionHash(await sha256(`${submission.slug}:${submission.language}:${submission.code.trim()}`));
  await updateLastSync({
    title: submission.title,
    slug: submission.slug,
    timestamp,
    status,
    commitUrl: result.commitUrl,
    errorMessage: result.readmeError ? `Solution saved; README not updated: ${result.readmeError}` : undefined,
  });

  // Same solution detected again: don't pile up "duplicate" rows for a file
  // the history already shows as synced.
  const alreadyRecorded =
    status === "duplicate" ? await findSyncedRecordForFile(result.solutionPath) : undefined;

  if (!alreadyRecorded) {
    await addSyncHistoryRecord({
      ...baseRecord(submission, settings),
      filePath: result.solutionPath,
      commitUrl: result.commitUrl,
      timestamp,
      status,
      version: result.version,
      changeKind:
        result.changeKind === "cosmetic" || result.changeKind === "same-approach" ? result.changeKind : undefined,
      errorMessage: result.readmeError ? `Solution saved; README not updated: ${result.readmeError}` : undefined,
    });
  }

  if (retryOf) {
    await updateSyncHistoryRecord(retryOf, { retryable: false, resolved: true });
    await deletePendingRetry(retryOf);
  }

  const file = result.solutionPath.split("/").pop();
  if (status === "success") {
    notify(
      settings,
      "Synced to GitHub ✓",
      result.version > 1
        ? `✓ ${submission.title} — new approach saved as ${file}`
        : `✓ ${submission.title} synced to GitHub`
    );
  } else if (status === "updated") {
    notify(
      settings,
      "Solution updated ✓",
      result.changeKind === "cosmetic"
        ? `✓ ${submission.title} — comments/formatting updated in ${file}`
        : `✓ ${submission.title} — ${file} updated`
    );
  } else {
    notify(settings, "Already synced", `Already synced — ${submission.title} (${file})`);
  }

  logger.info(`[LCSync] ${status}: ${result.solutionPath}`);
  return { ok: true, status, filePath: result.solutionPath };
}
