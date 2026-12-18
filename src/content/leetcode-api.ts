// ─── LeetCode Internal API Client ─────────────────────────────────────────────
// Fetches submission data from LeetCode's own GraphQL API.
// This is called AFTER an Accepted verdict is detected, to get the actual code.
//
// No secrets required — requests are made with the user's existing session
// cookie, which Chrome automatically attaches because we're on leetcode.com.

import { logger } from "@/utils/logger";
import { normalizeLanguageName } from "@/content/code-extractor";

// ── Types ──────────────────────────────────────────────────────────────────────

export interface SubmissionDetail {
  code: string;
  language: string;
  submissionId: string;
}

// ── GraphQL Queries ────────────────────────────────────────────────────────────

const RECENT_SUBMISSIONS_QUERY = `
  query recentAcSubmissions($username: String!, $limit: Int!) {
    recentAcSubmissionList(username: $username, limit: $limit) {
      id
      lang
      timestamp
      titleSlug
    }
  }
`;

const SUBMISSION_DETAIL_QUERY = `
  query submissionDetails($submissionId: Int!) {
    submissionDetails(submissionId: $submissionId) {
      code
      lang {
        name
        verboseName
      }
    }
  }
`;

// ── Internal Helpers ──────────────────────────────────────────────────────────

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch("https://leetcode.com/graphql/", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-csrftoken": getCsrfToken(),
      Referer: location.href,
    },
    credentials: "include",
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    throw new Error(`LeetCode GraphQL request failed: ${response.status} ${response.statusText}`);
  }

  const json = await response.json() as { data?: T; errors?: unknown[] };

  if (json.errors && json.errors.length > 0) {
    throw new Error(`LeetCode GraphQL returned errors: ${JSON.stringify(json.errors)}`);
  }

  if (!json.data) {
    throw new Error("LeetCode GraphQL response has no data.");
  }

  return json.data;
}

/**
 * Reads the CSRF token from the csrftoken cookie.
 * LeetCode requires this for API calls.
 */
function getCsrfToken(): string {
  const match = document.cookie.match(/(?:^|;)\s*csrftoken=([^;]+)/);
  return match ? match[1] : "";
}

// ── Username Detection ─────────────────────────────────────────────────────────

/**
 * Gets the currently logged-in LeetCode username.
 * Tries multiple DOM locations before falling back to API.
 */
export async function getCurrentUsername(): Promise<string | null> {
  // Strategy 1: Check meta tags or global JS state
  const metaEl = document.querySelector('meta[name="user-login"]');
  if (metaEl?.getAttribute("content")) {
    return metaEl.getAttribute("content");
  }

  // Strategy 2: Check localStorage / sessionStorage
  for (const key of ["LEETCODE_USER_NAME", "user_name", "username"]) {
    try {
      const val = localStorage.getItem(key) ?? sessionStorage.getItem(key);
      if (val && val.length > 0) return val.replace(/"/g, "");
    } catch { /* ignore */ }
  }

  // Strategy 3: Check submission author text in DOM (e.g., "Abhishek_2008 submitted at ...")
  const authorEls = document.querySelectorAll("div, span, p, a");
  for (const el of authorEls) {
    if (el.children.length > 1) continue;
    const text = el.textContent?.trim() ?? "";
    const submitMatch = text.match(/^([a-zA-Z0-9_-]+)\s+submitted at/i);
    if (submitMatch?.[1]) {
      return submitMatch[1];
    }
  }

  // Strategy 4: Profile links in nav
  const profileLinks = document.querySelectorAll<HTMLAnchorElement>('a[href*="/u/"], a[href*="/profile/"]');
  for (const link of profileLinks) {
    const match = link.href.match(/\/(?:u|profile)\/([^/?#]+)/);
    if (match?.[1]) return match[1];
  }

  // Strategy 5: Ask the GraphQL API
  try {
    const data = await graphql<{ userStatus: { username: string } }>(
      `query { userStatus { username } }`,
      {}
    );
    if (data.userStatus?.username) return data.userStatus.username;
  } catch (err) {
    logger.warn("[LeetCodeAPI] Could not fetch username via GraphQL:", err);
  }

  return null;
}

// ── Submission Fetching ────────────────────────────────────────────────────────

interface RecentSubmission {
  id: string;
  lang: string;
  timestamp: string;
  titleSlug: string;
}

interface RecentSubmissionsData {
  recentAcSubmissionList: RecentSubmission[];
}

interface SubmissionDetailsData {
  submissionDetails: {
    code: string;
    lang: {
      name: string;
      verboseName: string;
    };
  };
}

/**
 * Fetches the most recent accepted submission for a problem slug.
 *
 * This is the primary approach for code extraction. Called right after
 * an Accepted verdict is detected in the DOM.
 *
 * @param slug - The problem slug (e.g. "two-sum")
 * @param username - The logged-in user's LeetCode username
 */
export async function fetchLatestAcceptedSubmission(
  slug: string,
  username: string
): Promise<SubmissionDetail | null> {
  logger.info(`[LeetCodeAPI] Fetching recent accepted submissions for ${username}...`);

  // Step 1: Get list of recent accepted submissions
  let recentSubmissions: RecentSubmission[] = [];
  try {
    const data = await graphql<RecentSubmissionsData>(RECENT_SUBMISSIONS_QUERY, {
      username,
      limit: 10,
    });
    recentSubmissions = data.recentAcSubmissionList ?? [];
  } catch (err) {
    logger.error("[LeetCodeAPI] Failed to fetch recent submissions list:", err);
    return null;
  }

  // Step 2: Find the matching submission for this problem slug
  // Never fall back to a submission of a DIFFERENT problem — that would push
  // another problem's code under this problem's folder.
  const match = recentSubmissions.find((s) => s.titleSlug === slug);
  if (!match) {
    logger.warn(`[LeetCodeAPI] No recent accepted submission found for slug: ${slug}`);
    return null;
  }

  return fetchSubmissionDetail(match.id, match.lang);
}

/**
 * Fetches the code and language for a specific submission ID.
 */
export async function fetchSubmissionDetail(
  submissionId: string,
  langName: string = ""
): Promise<SubmissionDetail | null> {
  logger.info(`[LeetCodeAPI] Fetching details for submission #${submissionId}...`);

  try {
    const data = await graphql<SubmissionDetailsData>(SUBMISSION_DETAIL_QUERY, {
      submissionId: parseInt(submissionId, 10),
    });

    const detail = data.submissionDetails;
    if (!detail?.code) {
      logger.warn("[LeetCodeAPI] Submission details returned no code.");
      return null;
    }

    const rawLang = detail.lang?.verboseName ?? detail.lang?.name ?? langName;
    return {
      code: detail.code,
      language: normalizeLanguageName(rawLang),
      submissionId,
    };
  } catch (err) {
    logger.error(`[LeetCodeAPI] Failed to fetch submission detail #${submissionId}:`, err);
    return null;
  }
}

/**
 * High-level helper: gets code for the current problem after acceptance.
 * Returns null if username or code cannot be found.
 */
export async function fetchAcceptedCode(
  slug: string,
  submissionId?: string,
  staleSubmissionId?: string
): Promise<{
  code: string;
  language: string;
} | null> {
  // If specific submissionId is known and is NOT the stale pre-submit ID, fetch directly
  if (submissionId && /^\d+$/.test(submissionId) && submissionId !== staleSubmissionId) {
    const detail = await fetchSubmissionDetail(submissionId);
    if (detail?.code) {
      return { code: detail.code, language: detail.language };
    }
  }

  const username = await getCurrentUsername();
  if (!username) {
    logger.error("[LeetCodeAPI] Cannot fetch code: not logged in or username not found.");
    return null;
  }

  // Brief delay to let LeetCode record the submission server-side
  await new Promise((res) => setTimeout(res, 1500));

  let detail = await fetchLatestAcceptedSubmission(slug, username);

  // The accepted list can lag a moment behind the verdict — retry once
  if (!detail) {
    await new Promise((res) => setTimeout(res, 2000));
    detail = await fetchLatestAcceptedSubmission(slug, username);
  }

  // If the returned submission matches the stale ID from prior submission, wait and retry once
  if (detail && staleSubmissionId && detail.submissionId === staleSubmissionId) {
    logger.info("[LeetCodeAPI] Latest submission matched stale ID, waiting 2s for backend propagation...");
    await new Promise((res) => setTimeout(res, 2000));
    detail = await fetchLatestAcceptedSubmission(slug, username);
    if (detail && detail.submissionId === staleSubmissionId) {
      logger.warn("[LeetCodeAPI] Latest submission still matched stale ID after retry.");
      return null;
    }
  }

  if (!detail) {
    return null;
  }

  return { code: detail.code, language: detail.language };
}

const QUESTION_META_QUERY = `
  query questionMeta($titleSlug: String!) {
    question(titleSlug: $titleSlug) {
      difficulty
      title
      topicTags {
        name
        slug
      }
    }
  }
`;

export interface QuestionMeta {
  difficulty: import("@/types/leetcode").Difficulty | null;
  topicTags: string[]; // tag slugs, e.g. ["array", "hash-table"]
}

/**
 * Fetches official difficulty and topic tags from LeetCode GraphQL API.
 * Returns null if the request fails.
 */
export async function fetchQuestionMeta(slug: string): Promise<QuestionMeta | null> {
  try {
    const data = await graphql<{
      question?: {
        difficulty?: import("@/types/leetcode").Difficulty;
        topicTags?: Array<{ name: string; slug: string }>;
      };
    }>(QUESTION_META_QUERY, { titleSlug: slug });
    return {
      difficulty: data.question?.difficulty ?? null,
      topicTags: (data.question?.topicTags ?? []).map((t) => t.slug || t.name).filter(Boolean),
    };
  } catch (err) {
    logger.debug(`[LeetCodeAPI] Could not fetch question metadata via GraphQL:`, err);
    return null;
  }
}

/**
 * Fetches accurate official difficulty directly from LeetCode GraphQL API.
 */
export async function fetchQuestionDifficulty(
  slug: string
): Promise<import("@/types/leetcode").Difficulty | null> {
  return (await fetchQuestionMeta(slug))?.difficulty ?? null;
}
