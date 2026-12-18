// ─── GitHub REST API Client ────────────────────────────────────────────────────
// Thin wrapper around fetch() for the GitHub Contents API.
// Token is accepted in the constructor and used only in Authorization headers.
//
// Error handling:
//   - Network failures (offline, DNS, timeout) → NetworkError
//   - Non-2xx responses → GitHubApiError with isRetryable flag
//   - 404 on getFile → returns null (expected "file doesn't exist" case)
//   - Transient failures (5xx, network) are retried up to MAX_RETRIES times
//     with exponential backoff. Non-retryable errors (401, 403-perms, 404,
//     409, 422) are thrown immediately.

import type {
  GitHubUser,
  GitHubRepository,
  GitHubBranch,
  GitHubFileContents,
  GitHubCommitResponse,
} from "@/types/github";
import { GitHubApiError, NetworkError, isRetryable } from "@/utils/errors";
import { logger } from "@/utils/logger";

// ── Retry Configuration ───────────────────────────────────────────────────────

const MAX_RETRIES = 3;
const RETRY_BASE_MS = 1000; // 1s, 3s backoff
/** A request that hangs longer than this is aborted and reported as a network error. */
const REQUEST_TIMEOUT_MS = 20000;

export interface RepoTreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  sha: string;
}

/** URL-encode each path segment but keep the slashes. */
function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

// ── Interface ─────────────────────────────────────────────────────────────────

export interface GitHubApiClient {
  getAuthenticatedUser(): Promise<GitHubUser>;
  getUserRepos(): Promise<GitHubRepository[]>;
  getRepository(fullName: string): Promise<GitHubRepository>;
  getBranches(fullName: string): Promise<GitHubBranch[]>;
  getFile(repo: string, path: string, branch: string): Promise<GitHubFileContents | null>;
  getTree(repo: string, branch: string): Promise<{ entries: RepoTreeEntry[]; truncated: boolean }>;
  createFile(
    repo: string,
    path: string,
    content: string,
    message: string,
    branch: string
  ): Promise<GitHubCommitResponse>;
  updateFile(
    repo: string,
    path: string,
    content: string,
    message: string,
    sha: string,
    branch: string
  ): Promise<GitHubCommitResponse>;
}

// ── Implementation ────────────────────────────────────────────────────────────

export class GitHubApiClientImpl implements GitHubApiClient {
  constructor(private readonly token: string) {}

  async getAuthenticatedUser(): Promise<GitHubUser> {
    return this._callWithRetry<GitHubUser>("GET", "/user");
  }

  /**
   * Returns repositories the token owner has access to.
   * Paginates automatically up to 300 results (3 pages of 100).
   */
  async getUserRepos(): Promise<GitHubRepository[]> {
    const perPage = 100;
    const results: GitHubRepository[] = [];
    for (let page = 1; page <= 3; page++) {
      const batch = await this._callWithRetry<GitHubRepository[]>(
        "GET",
        `/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator`
      );
      results.push(...batch);
      if (batch.length < perPage) break;
    }
    return results;
  }

  async getRepository(fullName: string): Promise<GitHubRepository> {
    return this._callWithRetry<GitHubRepository>("GET", `/repos/${fullName}`);
  }

  /**
   * Returns all branches for a repository.
   * Paginates up to 300 branches (3 pages of 100).
   */
  async getBranches(fullName: string): Promise<GitHubBranch[]> {
    try {
      const perPage = 100;
      const results: GitHubBranch[] = [];
      for (let page = 1; page <= 3; page++) {
        const batch = await this._callWithRetry<GitHubBranch[]>(
          "GET",
          `/repos/${fullName}/branches?per_page=${perPage}&page=${page}`
        );
        results.push(...batch);
        if (batch.length < perPage) break;
      }
      return results;
    } catch (err) {
      logger.warn(`[Branches] Could not fetch branches for ${fullName}:`, err);
      return [];
    }
  }

  async getFile(
    repo: string,
    path: string,
    branch: string
  ): Promise<GitHubFileContents | null> {
    try {
      return await this._callWithRetry<GitHubFileContents>(
        "GET",
        `/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`
      );
    } catch (err) {
      // 404 means file does not exist yet — return null for create-or-update logic
      if (err instanceof GitHubApiError && err.statusCode === 404) return null;
      throw err;
    }
  }

  /**
   * Lists every file in the branch (one request). Used to find where a problem
   * already lives so it is never written to a second folder.
   * An empty repository (409) is reported as an empty tree.
   */
  async getTree(
    repo: string,
    branch: string
  ): Promise<{ entries: RepoTreeEntry[]; truncated: boolean }> {
    try {
      const res = await this._callWithRetry<{ tree?: RepoTreeEntry[]; truncated?: boolean }>(
        "GET",
        `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
      );
      return { entries: res.tree ?? [], truncated: Boolean(res.truncated) };
    } catch (err) {
      if (err instanceof GitHubApiError && err.statusCode === 409) {
        return { entries: [], truncated: false };
      }
      throw err;
    }
  }

  /**
   * Writes are NOT retried here: if a PUT times out after GitHub already
   * committed it, blindly re-sending would fail (422/409) or commit twice.
   * The caller re-reads the file and decides (see safePutFile).
   */
  async createFile(
    repo: string,
    path: string,
    content: string,
    message: string,
    branch: string
  ): Promise<GitHubCommitResponse> {
    return this._call<GitHubCommitResponse>(
      "PUT",
      `/repos/${repo}/contents/${encodePath(path)}`,
      { message, content: encodeBase64(content), branch }
    );
  }

  async updateFile(
    repo: string,
    path: string,
    content: string,
    message: string,
    sha: string,
    branch: string
  ): Promise<GitHubCommitResponse> {
    return this._call<GitHubCommitResponse>(
      "PUT",
      `/repos/${repo}/contents/${encodePath(path)}`,
      { message, content: encodeBase64(content), sha, branch }
    );
  }

  // ── Retry Wrapper ───────────────────────────────────────────────────────────

  /**
   * Wraps _call with limited exponential backoff for transient failures.
   *
   * Retry schedule:
   *   Attempt 1 — immediate
   *   Attempt 2 — ~1 s
   *   Attempt 3 — ~3 s
   *
   * Non-retryable errors (401, 403-perms, 404, 409, 422) throw immediately.
   * PUT requests (createFile, updateFile) are retried carefully: a successful
   * previous attempt may have committed already, so on retry we re-check the
   * file state in the caller (getFile before update) rather than double-PUT.
   */
  private async _callWithRetry<T>(
    method: string,
    endpoint: string,
    body?: unknown
  ): Promise<T> {
    let lastErr: unknown;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        return await this._call<T>(method, endpoint, body);
      } catch (err) {
        lastErr = err;

        if (!isRetryable(err)) {
          // Non-transient failure — throw immediately, no retry
          throw err;
        }

        if (attempt < MAX_RETRIES) {
          const delayMs = RETRY_BASE_MS * Math.pow(3, attempt - 1); // 1s, 3s
          logger.warn(
            `[API] Transient failure on ${method} ${endpoint} (attempt ${attempt}/${MAX_RETRIES}). ` +
            `Retrying in ${delayMs}ms…`
          );
          await sleep(delayMs);
        }
      }
    }

    throw lastErr;
  }

  // ── Core Fetch ──────────────────────────────────────────────────────────────

  private async _call<T>(method: string, endpoint: string, body?: unknown): Promise<T> {
    const url = `https://api.github.com${endpoint}`;
    let res: Response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: body !== undefined ? JSON.stringify(body) : null,
        signal: controller.signal,
      });
    } catch (fetchErr) {
      // fetch() itself threw — network offline, DNS failure, or our timeout
      const timedOut = controller.signal.aborted;
      const detail = timedOut
        ? `request timed out after ${REQUEST_TIMEOUT_MS / 1000}s`
        : fetchErr instanceof Error
          ? fetchErr.message
          : String(fetchErr);
      throw new NetworkError(detail);
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      // Read body for error detail WITHOUT logging raw content
      const bodyText = await res.text().catch(() => "");
      // GitHub signals primary rate limits with 403 + X-RateLimit-Remaining: 0
      const rateLimited = res.headers?.get?.("x-ratelimit-remaining") === "0";
      throw new GitHubApiError(res.status, rateLimited ? `rate limit exceeded. ${bodyText}` : bodyText);
    }

    return res.json() as Promise<T>;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Base64-encodes a UTF-8 string for the GitHub Contents API.
 * Using TextEncoder avoids issues with non-Latin characters in code solutions.
 */
function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}
