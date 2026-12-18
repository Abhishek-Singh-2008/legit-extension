// ─── Sync Statistics ─────────────────────────────────────────────────────────
// Single source of truth for dashboard/popup numbers (pure, testable).

import type { SyncHistoryRecord, SyncStats } from "@/types/settings";

/**
 * Aggregate history into stats.
 *
 * Difficulty / language breakdowns count distinct solution FILES on GitHub
 * (records with status "success", de-duplicated by file path) so they match
 * the repository — failed, duplicate and update events are not solutions.
 */
export function computeSyncStats(history: SyncHistoryRecord[]): SyncStats {
  const stats: SyncStats = {
    total: history.length,
    success: 0,
    updated: 0,
    solutions: 0,
    failed: 0,
    duplicate: 0,
    skipped: 0,
    authFailed: 0,
    byDifficulty: { Easy: 0, Medium: 0, Hard: 0 },
    byLanguage: {},
    lastSyncTimestamp: history[0]?.timestamp,
  };

  const seenFiles = new Set<string>();

  for (const item of history) {
    switch (item.status) {
      case "success":
        stats.success++;
        break;
      case "updated":
        stats.updated++;
        break;
      case "failed":
        stats.failed++;
        break;
      case "duplicate":
        stats.duplicate++;
        break;
      case "skipped":
        stats.skipped++;
        break;
      case "auth":
        stats.authFailed++;
        break;
    }

    if (item.status !== "success") continue;
    const key = item.filePath ?? `${item.slug}:${item.language ?? ""}:${item.id}`;
    if (seenFiles.has(key)) continue;
    seenFiles.add(key);
    stats.solutions++;

    if (item.difficulty && item.difficulty in stats.byDifficulty) {
      stats.byDifficulty[item.difficulty]++;
    }
    if (item.language) {
      stats.byLanguage[item.language] = (stats.byLanguage[item.language] ?? 0) + 1;
    }
  }

  return stats;
}

/** Share of attempts that ended with the solution safely on GitHub. */
export function successRate(stats: SyncStats): number {
  const ok = stats.success + stats.updated + stats.duplicate;
  return stats.total > 0 ? Math.round((ok / stats.total) * 100) : 0;
}
