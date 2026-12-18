// ─── Settings / Storage Types ────────────────────────────────────────────────

export interface ExtensionSettings {
  // GitHub auth
  githubToken?: string;
  githubUsername?: string;
  githubAvatarUrl?: string;

  // Repository config — set by user after auth via dropdown selection
  githubRepoOwner?: string;  // e.g. "Abhishek-Singh-2008"
  githubRepoName?: string;   // e.g. "leetcode-solutions-test"
  githubBranch?: string;     // e.g. "main" — user-selected, never assumed
  baseDirectory: string; // e.g. "algorithms"
  folderFormat: FolderFormat;

  // Sync behaviour
  autoSync: boolean;
  generateReadme: boolean;
  notifications: boolean;

  // Commit messages
  commitMessageFormat: string; // e.g. "feat: add {title} solution"

  // Deduplication
  recentSubmissionHashes: string[]; // up to last 100

  // AI Complexity & Approach Analysis
  aiEnabled: boolean;
  aiProvider: AIProvider;
  aiApiKey?: string;
  aiModel?: string;
  aiCustomEndpoint?: string;

  // Last sync
  lastSync?: LastSyncRecord;
}

export type AIProvider = "gemini" | "groq" | "openai" | "anthropic" | "openrouter" | "custom";

export interface AIAnalysisResult {
  approach: string;
  timeComplexity: string;
  timeReason: string;
  spaceComplexity: string;
  spaceReason: string;
  error?: string;
}

export type FolderFormat =
  | "{topic}/{slug}"
  | "{slug}"
  | "{difficulty}/{slug}"
  | "{slug}/{language}";

/**
 * Typed status for each sync attempt — enables rich UI rendering.
 *
 * success   — a NEW solution file was committed (new problem or new approach)
 * updated   — an existing solution file was updated in place
 *             (comment/formatting-only change or same-approach edit)
 * failed    — GitHub API or network error
 * skipped   — autoSync off or other intentional skip
 * duplicate — identical code already in the repository, nothing written
 * auth      — authentication expired or invalid
 */
export type SyncStatus = "success" | "updated" | "failed" | "skipped" | "duplicate" | "auth";

export interface LastSyncRecord {
  title: string;
  slug: string;
  timestamp: string;     // ISO 8601
  status: SyncStatus;
  commitUrl?: string;
  errorMessage?: string;
}

export interface SyncHistoryRecord {
  id: string;
  title: string;
  slug: string;
  difficulty?: "Easy" | "Medium" | "Hard";
  language?: string;
  repository?: string;
  branch?: string;
  filePath?: string;
  commitUrl?: string;
  timestamp: string;
  status: SyncStatus;
  errorMessage?: string;
  /** Approach number: 1 = solution.<ext>, 2 = solution_2.<ext>, … */
  version?: number;
  /** For "updated": "cosmetic" (comments/formatting) or "same-approach" */
  changeKind?: "cosmetic" | "same-approach";
  /** Failed/auth record whose submission was kept so it can be retried */
  retryable?: boolean;
  /** Set on a failed record once a retry of it succeeded */
  resolved?: boolean;
}

export interface SyncStats {
  total: number;
  /** New solution files created */
  success: number;
  /** Existing solution files updated in place */
  updated: number;
  /** Distinct solution files this history has put on GitHub */
  solutions: number;
  failed: number;
  duplicate: number;
  skipped: number;
  authFailed: number;
  byDifficulty: {
    Easy: number;
    Medium: number;
    Hard: number;
  };
  byLanguage: Record<string, number>;
  lastSyncTimestamp?: string;
}

// Sensible defaults shipped with the extension
export const DEFAULT_SETTINGS: ExtensionSettings = {
  baseDirectory: "algorithms",
  folderFormat: "{topic}/{slug}",
  autoSync: true,
  generateReadme: true,
  notifications: true,
  commitMessageFormat: "feat: add {title} solution",
  recentSubmissionHashes: [],
  aiEnabled: false,
  aiProvider: "gemini",
};
