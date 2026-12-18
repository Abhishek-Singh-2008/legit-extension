// ─── Storage Layer ────────────────────────────────────────────────────────────
// Typed wrapper around chrome.storage.local.
// All reads/writes go through this module so the storage schema is centralised.

import {
  ExtensionSettings,
  DEFAULT_SETTINGS,
  LastSyncRecord,
  SyncHistoryRecord,
  SyncStats,
} from "@/types/settings";
import { logger } from "@/utils/logger";
import { computeSyncStats } from "@/utils/stats";
import type { LeetCodeProblem, LeetCodeSubmission } from "@/types/leetcode";

// ── Storage Keys ──────────────────────────────────────────────────────────────
const SETTINGS_KEY = "extensionSettings";
const CURRENT_PROBLEM_KEY = "currentProblem";
const HISTORY_KEY = "syncHistory";
const PENDING_RETRY_KEY = "pendingRetries";
const MAX_PENDING_RETRIES = 20;
const MAX_HASHES = 100; // keep last N submission hashes
const MAX_HISTORY_RECORDS = 200; // keep last N sync history records

// ── Settings ──────────────────────────────────────────────────────────────────

/** Load settings from chrome.storage.local, merging with defaults. */
export async function loadSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = result[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...stored };
}

/** Persist a partial settings update to chrome.storage.local. */
export async function saveSettings(
  settings: Partial<ExtensionSettings>
): Promise<void> {
  const current = await loadSettings();
  const merged = { ...current, ...settings };
  await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  logger.debug("Settings saved.");
}

// ── Auth Credential Helpers ───────────────────────────────────────────────────

/**
 * Saves the PAT and account identity AFTER successful token verification.
 * Does NOT save any repository config — that is a separate step.
 * Token is stored in chrome.storage.local and is intentionally not logged.
 */
export async function saveAuthCredentials(
  token: string,
  username: string,
  avatarUrl: string
): Promise<void> {
  const current = await loadSettings();
  await chrome.storage.local.set({
    [SETTINGS_KEY]: {
      ...current,
      githubToken: token,
      githubUsername: username,
      githubAvatarUrl: avatarUrl,
    },
  });
  logger.info("Auth credentials saved.");
}

/**
 * Saves the selected repository and branch configuration.
 * Called after the user selects from the repo dropdown and clicks Save.
 */
export async function saveRepoConfig(
  owner: string,
  name: string,
  branch: string
): Promise<void> {
  await saveSettings({
    githubRepoOwner: owner,
    githubRepoName: name,
    githubBranch: branch,
  });
  logger.info(`Repo config saved: ${owner}/${name} @ ${branch}`);
}

/**
 * Clears only repository configuration (owner, name, branch).
 * Called separately or as part of disconnect.
 */
export async function clearRepoConfig(): Promise<void> {
  const current = await loadSettings();
  const {
    githubRepoOwner: _o,
    githubRepoName: _n,
    githubBranch: _b,
    ...rest
  } = current;
  await chrome.storage.local.set({ [SETTINGS_KEY]: rest });
  logger.info("Repo config cleared.");
}

/**
 * Clears the stored PAT, account metadata AND repository configuration.
 * Preserves all unrelated settings (autoSync, folderFormat, etc.)
 */
export async function clearAuthCredentials(): Promise<void> {
  const current = await loadSettings();
  const {
    githubToken: _t,
    githubUsername: _u,
    githubAvatarUrl: _a,
    githubRepoOwner: _o,
    githubRepoName: _n,
    githubBranch: _b,
    ...rest
  } = current;
  await chrome.storage.local.set({ [SETTINGS_KEY]: rest });
  logger.info("Auth credentials and repo config cleared.");
}

/**
 * Returns the raw stored token — for use ONLY in the service worker
 * to set the Authorization header. Never send this to popup or content scripts.
 */
export async function loadAuthToken(): Promise<string | null> {
  const settings = await loadSettings();
  return settings.githubToken ?? null;
}

/**
 * Returns a sanitized connection status object — no token included.
 * Includes repo config so the UI can render the selected repository.
 */
export interface ConnectionStatus {
  connected: boolean;
  username?: string;
  avatarUrl?: string;
  repoOwner?: string;
  repoName?: string;
  branch?: string;
}

export async function loadConnectionStatus(): Promise<ConnectionStatus> {
  const settings = await loadSettings();
  const connected = Boolean(settings.githubToken && settings.githubUsername);
  const avatarUrl =
    settings.githubAvatarUrl ||
    (settings.githubUsername ? `https://github.com/${settings.githubUsername}.png` : undefined);

  return {
    connected,
    username: settings.githubUsername,
    avatarUrl,
    repoOwner: settings.githubRepoOwner,
    repoName: settings.githubRepoName,
    branch: settings.githubBranch,
  };
}

// ── Current Problem ───────────────────────────────────────────────────────────

/** Store the most recently detected LeetCode problem. */
export async function saveCurrentProblem(
  problem: LeetCodeProblem | null
): Promise<void> {
  await chrome.storage.local.set({ [CURRENT_PROBLEM_KEY]: problem });
  logger.debug("Current problem saved:", problem?.slug ?? "null");
}

/** Load the most recently detected LeetCode problem. */
export async function loadCurrentProblem(): Promise<LeetCodeProblem | null> {
  const result = await chrome.storage.local.get(CURRENT_PROBLEM_KEY);
  return (result[CURRENT_PROBLEM_KEY] as LeetCodeProblem | null | undefined) ?? null;
}

// ── Submission Hashes ─────────────────────────────────────────────────────────

/** Record a successfully synced submission hash for deduplication. */
export async function recordSubmissionHash(hash: string): Promise<void> {
  const settings = await loadSettings();
  const hashes = [hash, ...settings.recentSubmissionHashes].slice(0, MAX_HASHES);
  await saveSettings({ recentSubmissionHashes: hashes });
}

/** Check if a hash was recently synced. */
export async function isSubmissionDuplicate(hash: string): Promise<boolean> {
  const settings = await loadSettings();
  return settings.recentSubmissionHashes.includes(hash);
}

// ── Sync Record & History (Phase 10) ─────────────────────────────────────────

/** Update the last sync record (preserves existing Phase 8/9 behaviour). */
export async function updateLastSync(record: LastSyncRecord): Promise<void> {
  await saveSettings({ lastSync: record });
}

/**
 * Loads sync history records from storage.
 * Missing syncHistory is treated as empty array [].
 * Returns newest records first.
 */
export async function loadSyncHistory(limit?: number): Promise<SyncHistoryRecord[]> {
  const result = await chrome.storage.local.get(HISTORY_KEY);
  const history = (result[HISTORY_KEY] as SyncHistoryRecord[] | undefined) ?? [];
  if (limit && limit > 0) {
    return history.slice(0, limit);
  }
  return history;
}

let historyWriteLock = Promise.resolve();

async function _addSyncHistoryRecordInternal(
  entry: Omit<SyncHistoryRecord, "id">
): Promise<SyncHistoryRecord> {
  const existing = await loadSyncHistory();

  // Ensure commitUrl is only saved if valid HTTPS GitHub URL
  let safeCommitUrl: string | undefined = undefined;
  if (entry.commitUrl && entry.commitUrl.startsWith("https://github.com/")) {
    safeCommitUrl = entry.commitUrl;
  }

  // Idempotency check: prevent duplicate records for the same logical submission event
  const entryTimestampMs = new Date(entry.timestamp).getTime();
  const duplicate = existing.find((rec) => {
    // Must match the same problem slug, language, and status
    if (rec.slug !== entry.slug || rec.language !== entry.language || rec.status !== entry.status) {
      return false;
    }

    // 1. If both records have commit URLs, match on exact commitUrl
    if (safeCommitUrl && rec.commitUrl && safeCommitUrl === rec.commitUrl) {
      return true;
    }

    // 2. If both records have filePath, check if timestamp is within 60 seconds (same push cycle)
    const recTimestampMs = new Date(rec.timestamp).getTime();
    const timeDiffMs = Math.abs(entryTimestampMs - recTimestampMs);

    if (entry.filePath && rec.filePath === entry.filePath && timeDiffMs < 60000) {
      return true;
    }

    // 3. Near-simultaneous events for the same problem/language/status (< 15 seconds)
    //    — only when they are not about two DIFFERENT files (e.g. two approaches)
    const differentFiles = Boolean(entry.filePath && rec.filePath && entry.filePath !== rec.filePath);
    if (timeDiffMs < 15000 && !differentFiles) {
      return true;
    }

    return false;
  });

  if (duplicate) {
    logger.info(`[History] Duplicate history record suppressed for "${entry.title}" (${entry.status})`);
    return duplicate;
  }

  const id = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const record: SyncHistoryRecord = {
    ...entry,
    id,
    commitUrl: safeCommitUrl,
  };

  const updated = [record, ...existing].slice(0, MAX_HISTORY_RECORDS);
  await chrome.storage.local.set({ [HISTORY_KEY]: updated });
  logger.info(`[History] Added record ${record.id} for "${record.title}" (${record.status})`);
  return record;
}

/**
 * Adds a new sync history record.
 * Serialized via Promise queue to prevent concurrent race conditions.
 * Keeps at most MAX_HISTORY_RECORDS (200), newest first.
 * Never stores tokens or sensitive auth credentials.
 */
export async function addSyncHistoryRecord(
  entry: Omit<SyncHistoryRecord, "id">
): Promise<SyncHistoryRecord> {
  return new Promise((resolve, reject) => {
    historyWriteLock = historyWriteLock
      .then(() => _addSyncHistoryRecordInternal(entry))
      .then(resolve)
      .catch(reject);
  });
}

/**
 * Clears stored sync history records.
 * Preserves extension settings, auth, and repo configuration.
 */
export async function clearSyncHistory(): Promise<void> {
  await chrome.storage.local.set({ [HISTORY_KEY]: [], [PENDING_RETRY_KEY]: {} });
  await saveSettings({ recentSubmissionHashes: [], lastSync: undefined });
  logger.info("[History] Sync history and deduplication cache cleared.");
}

/**
 * Calculates aggregate sync statistics across stored history.
 */
export async function loadSyncStats(): Promise<SyncStats> {
  return computeSyncStats(await loadSyncHistory());
}

/** Patch one history record in place (serialized with other history writes). */
export async function updateSyncHistoryRecord(
  id: string,
  patch: Partial<Omit<SyncHistoryRecord, "id">>
): Promise<void> {
  return new Promise((resolve, reject) => {
    historyWriteLock = historyWriteLock
      .then(async () => {
        const history = await loadSyncHistory();
        const idx = history.findIndex((r) => r.id === id);
        if (idx === -1) return;
        history[idx] = { ...history[idx], ...patch };
        await chrome.storage.local.set({ [HISTORY_KEY]: history });
      })
      .then(resolve)
      .catch(reject);
  });
}

/**
 * Find the most recent record that already represents this file on GitHub
 * (success / updated / duplicate) — used to avoid piling up "duplicate" rows
 * when the same solution is detected again.
 */
export async function findSyncedRecordForFile(
  filePath: string
): Promise<SyncHistoryRecord | undefined> {
  const history = await loadSyncHistory();
  return history.find(
    (r) =>
      r.filePath === filePath &&
      (r.status === "success" || r.status === "updated" || r.status === "duplicate")
  );
}

// ── Pending Retries ──────────────────────────────────────────────────────────
// A failed sync keeps its submission (code included) so the user can retry it
// from the dashboard without resubmitting on LeetCode. Stored locally only.

type PendingRetries = Record<string, LeetCodeSubmission>;

export async function savePendingRetry(historyId: string, submission: LeetCodeSubmission): Promise<void> {
  const res = await chrome.storage.local.get(PENDING_RETRY_KEY);
  const pending = (res[PENDING_RETRY_KEY] as PendingRetries | undefined) ?? {};
  pending[historyId] = submission;
  const ids = Object.keys(pending);
  // keep only the newest MAX_PENDING_RETRIES (ids start with a timestamp)
  for (const old of ids.sort().slice(0, Math.max(0, ids.length - MAX_PENDING_RETRIES))) {
    delete pending[old];
  }
  await chrome.storage.local.set({ [PENDING_RETRY_KEY]: pending });
}

export async function loadPendingRetry(historyId: string): Promise<LeetCodeSubmission | null> {
  const res = await chrome.storage.local.get(PENDING_RETRY_KEY);
  return ((res[PENDING_RETRY_KEY] as PendingRetries | undefined) ?? {})[historyId] ?? null;
}

export async function deletePendingRetry(historyId: string): Promise<void> {
  const res = await chrome.storage.local.get(PENDING_RETRY_KEY);
  const pending = (res[PENDING_RETRY_KEY] as PendingRetries | undefined) ?? {};
  delete pending[historyId];
  await chrome.storage.local.set({ [PENDING_RETRY_KEY]: pending });
}

// ── Reset ─────────────────────────────────────────────────────────────────────

/** Clear all stored data (for reset/logout). */
export async function clearAllStorage(): Promise<void> {
  await chrome.storage.local.clear();
  logger.info("All storage cleared.");
}
