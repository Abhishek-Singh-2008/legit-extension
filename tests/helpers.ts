import type { LeetCodeSubmission } from "@/types/leetcode";
import { DEFAULT_SETTINGS, type ExtensionSettings } from "@/types/settings";
import * as F from "./fixtures/solutions";

export const TOKEN = "github_pat_SECRET_TOKEN_123";

export function settings(over: Partial<ExtensionSettings> = {}): ExtensionSettings {
  return {
    ...DEFAULT_SETTINGS,
    githubToken: TOKEN,
    githubUsername: "tester",
    githubRepoOwner: "o",
    githubRepoName: "r",
    githubBranch: "main",
    aiEnabled: false,
    ...over,
  };
}

export function twoSum(code = F.PY_TWO_SUM_HASH, over: Partial<LeetCodeSubmission> = {}): LeetCodeSubmission {
  return {
    title: "Two Sum",
    slug: "two-sum",
    url: "https://leetcode.com/problems/two-sum/",
    difficulty: "Easy",
    language: "Python3",
    code,
    submittedAt: "2026-12-19T10:00:00.000Z",
    topicTags: ["array", "hash-table"],
    ...over,
  };
}

export async function saveSettingsToStorage(s: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({ extensionSettings: s });
}
