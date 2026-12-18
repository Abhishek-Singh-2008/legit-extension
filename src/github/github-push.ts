// ─── GitHub Push Orchestrator ─────────────────────────────────────────────────
// Pushes an accepted LeetCode submission (solution file + optional README.md)
// to the user's configured GitHub repository using the GitHub REST API.
//
// Guarantees:
//   • One logical solution → one file. Identical code is never written twice.
//   • Comment/formatting-only edits and small same-approach edits UPDATE the
//     existing file in place (same path).
//   • A genuinely different approach gets its own file (solution_2.py, …) and
//     never overwrites an earlier approach.
//   • A problem that already exists anywhere under the base directory (older
//     folder layout, different topic tag) is reused — never duplicated.
//   • Writes are idempotent: after a timeout/conflict the file is re-read
//     before writing again, so a retry never creates a duplicate commit.
//
// Token containment: token received as parameter, passed only to GitHubApiClientImpl
// which puts it in Authorization headers. Never logged.

import { logger } from "@/utils/logger";
import { GitHubApiClientImpl, type GitHubApiClient, type RepoTreeEntry } from "@/github/github-api";
import { getFilePaths } from "@/github/github-repository";
import { generateReadme, formatCommitMessage } from "@/github/github-file";
import { languageToExtension } from "@/utils/slugify";
import { analyzeComplexity } from "@/ai/ai-client";
import { classifyChange, structuralSimilarity, type ChangeKind } from "@/utils/code-compare";
import {
  ConfigurationError,
  CodeExtractionError,
  GitHubApiError,
  AuthExpiredError,
  NetworkError,
  getErrorMessage,
} from "@/utils/errors";
import type { LeetCodeSubmission } from "@/types/leetcode";
import type { AIAnalysisResult, ExtensionSettings } from "@/types/settings";

export type PushOutcome = "created" | "updated" | "duplicate";

export interface PushResult {
  outcome: PushOutcome;
  commitUrl: string;
  solutionPath: string;
  /** 1 for solution.<ext>, 2 for solution_2.<ext>, … */
  version: number;
  /** For "updated": cosmetic (comments/format) or same-approach edit */
  changeKind?: ChangeKind;
  /** Set when the solution was committed but the README could not be */
  readmeError?: string;
  /** Kept for backwards compatibility with older callers */
  isDuplicate?: boolean;
}

/** Base64 decoder with UTF-8 support for comparing existing GitHub files. */
export function decodeBase64(b64: string): string {
  try {
    const binary = atob(b64.replace(/[\r\n\s]/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function normalizeCode(code: string): string {
  return code.replace(/\r\n?/g, "\n").trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

function joinPath(dir: string, file: string): string {
  return dir ? `${dir}/${file}` : file;
}

function solutionFileName(version: number, ext: string): string {
  return version <= 1 ? `solution.${ext}` : `solution_${version}.${ext}`;
}

interface ExistingSolution {
  path: string;
  version: number;
}

interface TargetLocation {
  dir: string;
  existing: ExistingSolution[];
}

/**
 * Find where this problem already lives in the repository, from a full tree
 * listing. Returns null when the problem is not in the repo yet.
 *
 * A problem folder is a directory named exactly like the slug (under the base
 * directory) that directly contains a solution file or README.md — possibly in
 * a per-language subfolder ({slug}/{language} layout).
 */
export function locateExistingProblem(
  entries: RepoTreeEntry[],
  submission: Pick<LeetCodeSubmission, "slug" | "language">,
  baseDirectory: string,
  folderFormat: ExtensionSettings["folderFormat"]
): TargetLocation | null {
  const ext = languageToExtension(submission.language);
  const cleanBase = baseDirectory.replace(/\/+$/, "");
  const basePrefix = cleanBase ? `${escapeRegExp(cleanBase)}/` : "";
  const fileRe = new RegExp(
    `^(${basePrefix}(?:[^/]+/)*?${escapeRegExp(submission.slug)})/(?:([^/]+)/)?` +
      `(solution(?:_(\\d+))?\\.[A-Za-z0-9]+|README\\.md)$`
  );

  // dir → solutions with this language's extension
  const sameExt = new Map<string, ExistingSolution[]>();
  const problemDirs: string[] = [];

  for (const e of entries) {
    if (e.type !== "blob") continue;
    const m = fileRe.exec(e.path);
    if (!m) continue;
    const problemDir = m[1];
    if (!problemDirs.includes(problemDir)) problemDirs.push(problemDir);

    const file = m[3];
    if (file.startsWith("solution") && file.endsWith(`.${ext}`)) {
      const dir = dirname(e.path);
      const list = sameExt.get(dir) ?? [];
      list.push({ path: e.path, version: m[4] ? parseInt(m[4], 10) : 1 });
      sameExt.set(dir, list);
    }
  }

  // 1. A folder that already holds this language's solutions wins
  if (sameExt.size > 0) {
    const [dir, existing] = [...sameExt.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    return { dir, existing: existing.sort((a, b) => a.version - b.version) };
  }

  // 2. The problem exists in another language — keep all languages together
  if (problemDirs.length > 0) {
    const problemDir = problemDirs.sort((a, b) => a.length - b.length)[0];
    const dir =
      folderFormat === "{slug}/{language}"
        ? `${problemDir}/${submission.language.toLowerCase()}`
        : problemDir;
    return { dir, existing: [] };
  }

  return null;
}

/**
 * Pushes a solution to the user's configured GitHub repository.
 *
 * Throws ConfigurationError if repository is not configured.
 * Throws AuthExpiredError on HTTP 401.
 * Throws GitHubApiError or NetworkError on other API/network failures.
 */
export async function pushSubmissionToGitHub(
  submission: LeetCodeSubmission,
  token: string,
  settings: ExtensionSettings,
  clientOverride?: GitHubApiClient
): Promise<PushResult> {
  if (!submission.code || submission.code.trim().length === 0) {
    throw new CodeExtractionError("Extracted solution code is empty.");
  }

  const owner = settings.githubRepoOwner;
  const name = settings.githubRepoName;
  const branch = settings.githubBranch;
  if (!owner || !name || !branch) {
    throw new ConfigurationError(
      "GitHub repository is not configured. Open Settings and select a repository."
    );
  }

  const repo = `${owner}/${name}`;
  const client: GitHubApiClient = clientOverride ?? new GitHubApiClientImpl(token);
  const baseDir = settings.baseDirectory ?? "algorithms";
  const folderFormat = settings.folderFormat ?? "{topic}/{slug}";
  const ext = languageToExtension(submission.language);

  try {
    // ── 1. Where does this problem live? ────────────────────────────────────
    const location = await resolveLocation(client, repo, branch, submission, baseDir, folderFormat, ext);
    logger.info(
      `[LCSync] Problem folder: ${location.dir || "(repo root)"} — ${location.existing.length} existing ${ext} solution(s)`
    );

    // ── 2. Compare against every existing approach ──────────────────────────
    const newCode = normalizeCode(submission.code);
    let best: { sol: ExistingSolution; kind: ChangeKind; score: number } | null = null;

    for (const sol of location.existing) {
      const file = await client.getFile(repo, sol.path, branch);
      if (!file) continue;
      const oldCode = decodeBase64(file.content);
      const kind = classifyChange(oldCode, newCode, submission.language);
      if (kind === "different") continue;
      const rank = { identical: 3, cosmetic: 2, "same-approach": 1, different: 0 }[kind];
      const score = rank + structuralSimilarity(oldCode, newCode, submission.language) / 10;
      if (!best || score > best.score) best = { sol, kind, score };
      if (kind === "identical") break;
    }

    if (best?.kind === "identical") {
      logger.info(`[LCSync] Identical to ${best.sol.path} — nothing to write.`);
      return {
        outcome: "duplicate",
        isDuplicate: true,
        commitUrl: `https://github.com/${repo}/blob/${branch}/${best.sol.path}`,
        solutionPath: best.sol.path,
        version: best.sol.version,
      };
    }

    // ── 3. Decide the target file ───────────────────────────────────────────
    let outcome: PushOutcome;
    let version: number;
    let targetPath: string;
    let changeKind: ChangeKind | undefined;

    if (best) {
      outcome = "updated";
      version = best.sol.version;
      targetPath = best.sol.path;
      changeKind = best.kind;
    } else {
      outcome = "created";
      version = location.existing.reduce((max, s) => Math.max(max, s.version), 0) + 1;
      targetPath = joinPath(location.dir, solutionFileName(version, ext));
    }
    const readmePath = joinPath(dirname(targetPath), "README.md");
    const filename = targetPath.split("/").pop() ?? solutionFileName(version, ext);

    logger.info(`[LCSync] ${outcome} → ${targetPath} (version ${version}${changeKind ? `, ${changeKind}` : ""})`);

    // ── 4. Commit message ───────────────────────────────────────────────────
    let commitMessage: string;
    if (outcome === "updated") {
      commitMessage =
        changeKind === "cosmetic"
          ? `docs: update comments/formatting in ${submission.title} (${filename})`
          : `refactor: update ${submission.title} solution (${filename})`;
    } else {
      commitMessage = formatCommitMessage(
        settings.commitMessageFormat ?? "feat: add {title} solution",
        submission
      );
      if (version > 1) commitMessage = `${commitMessage} (v${version} approach)`;
    }

    // ── 5. Complexity analysis runs while the solution is uploaded ──────────
    const aiPromise: Promise<AIAnalysisResult | undefined> =
      settings.generateReadme && settings.aiEnabled && settings.aiApiKey?.trim()
        ? analyzeComplexity({
            provider: settings.aiProvider,
            apiKey: settings.aiApiKey,
            model: settings.aiModel,
            customEndpoint: settings.aiCustomEndpoint,
            title: submission.title,
            language: submission.language,
            code: submission.code,
          }).catch((aiErr: unknown) => ({
            approach: "",
            timeComplexity: "",
            timeReason: "",
            spaceComplexity: "",
            spaceReason: "",
            error: aiErr instanceof Error ? aiErr.message : "Complexity analysis unavailable",
          }))
        : Promise.resolve(undefined);

    // ── 6. Solution file ────────────────────────────────────────────────────
    const commitUrl = await safePutFile(client, repo, targetPath, submission.code, commitMessage, branch);
    logger.info(`[LCSync] Solution committed: ${commitUrl}`);

    // ── 7. README (a failure here must not hide that the solution is saved) ─
    let readmeError: string | undefined;
    if (settings.generateReadme) {
      try {
        const aiResult = await aiPromise;
        if (aiResult?.error) logger.warn(`[LCSync] Complexity analysis notice: ${aiResult.error}`);

        const existingReadme = await client.getFile(repo, readmePath, branch);
        const readmeContent = generateReadme(submission, aiResult, {
          filename,
          version,
          existingContent: existingReadme?.content ? decodeBase64(existingReadme.content) : undefined,
        });
        await safePutFile(
          client,
          repo,
          readmePath,
          readmeContent,
          `docs: update README for ${submission.title} (${filename})`,
          branch
        );
        logger.info(`[LCSync] README committed: ${readmePath}`);
      } catch (err) {
        if (err instanceof GitHubApiError && err.statusCode === 401) throw err;
        readmeError = getErrorMessage(err);
        logger.warn(`[LCSync] Solution saved but README update failed: ${readmeError}`);
      }
    }

    return { outcome, commitUrl, solutionPath: targetPath, version, changeKind, readmeError, isDuplicate: false };
  } catch (err) {
    if (err instanceof GitHubApiError && err.statusCode === 401) {
      logger.warn("[LCSync] GitHub request failed: 401 Unauthorized");
      throw new AuthExpiredError();
    }
    if (err instanceof GitHubApiError) logger.warn(`[LCSync] GitHub request failed: ${err.statusCode}`);
    throw err;
  }
}

/**
 * Find the folder for this submission and the approach files already in it.
 * Uses one tree listing; falls back to probing the computed path when the tree
 * is unavailable or too large.
 */
async function resolveLocation(
  client: GitHubApiClient,
  repo: string,
  branch: string,
  submission: LeetCodeSubmission,
  baseDir: string,
  folderFormat: ExtensionSettings["folderFormat"],
  ext: string
): Promise<TargetLocation> {
  const computedDir = dirname(getFilePaths(submission, baseDir, folderFormat, 1).solutionPath);

  try {
    const tree = await client.getTree(repo, branch);
    if (!tree.truncated) {
      const found = locateExistingProblem(tree.entries, submission, baseDir, folderFormat);
      if (found && found.dir !== computedDir) {
        logger.info(`[LCSync] Problem already exists at ${found.dir} — reusing it instead of ${computedDir}`);
      }
      return found ?? { dir: computedDir, existing: [] };
    }
    logger.warn("[LCSync] Repository tree is truncated — probing the computed folder instead.");
  } catch (err) {
    if (err instanceof GitHubApiError && (err.statusCode === 401 || err.statusCode === 404)) throw err;
    logger.warn("[LCSync] Could not list repository tree — probing the computed folder:", getErrorMessage(err));
  }

  // Fallback: probe solution.<ext>, solution_2.<ext>, … in the computed folder
  const existing: ExistingSolution[] = [];
  for (let v = 1; v <= 50; v++) {
    const path = joinPath(computedDir, solutionFileName(v, ext));
    const file = await client.getFile(repo, path, branch);
    if (!file) break;
    existing.push({ path, version: v });
  }
  return { dir: computedDir, existing };
}

/**
 * Create or update a file idempotently, returning a GitHub URL for the result.
 *
 * Before every attempt the current file is re-read:
 *   • already has exactly this content → done (a previous attempt succeeded
 *     even though its response was lost) — no second commit
 *   • otherwise PUT with the fresh SHA
 * Conflicts (409/422), timeouts and transient errors are retried up to 3 times.
 */
export async function safePutFile(
  client: GitHubApiClient,
  repo: string,
  path: string,
  content: string,
  message: string,
  branch: string
): Promise<string> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const existing = await client.getFile(repo, path, branch);
      if (existing && normalizeCode(decodeBase64(existing.content)) === normalizeCode(content)) {
        logger.info(`[LCSync] ${path} already has this content — no commit needed.`);
        return `https://github.com/${repo}/blob/${branch}/${path}`;
      }
      const res = existing
        ? await client.updateFile(repo, path, content, message, existing.sha, branch)
        : await client.createFile(repo, path, content, message, branch);
      return res.commit.html_url;
    } catch (err) {
      lastErr = err;
      const retryable =
        err instanceof NetworkError ||
        (err instanceof GitHubApiError &&
          (err.statusCode === 409 || err.statusCode === 422 || err.isRetryable));
      if (retryable && attempt < 3) {
        logger.warn(`[LCSync] Write to ${path} failed (${getErrorMessage(err)}), re-checking and retrying…`);
        await new Promise((res) => setTimeout(res, 1000 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
