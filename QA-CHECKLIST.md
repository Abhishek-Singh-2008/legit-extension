# Legit – LeetCode to GitHub Sync
## QA & Release Acceptance Checklist — results

**Objective:** every accepted LeetCode solution is synced correctly, without duplicate files, lost updates, or incorrect approach detection.

**Legend**

| Mark | Meaning |
|---|---|
| ✅ | Passes — covered by an automated test (`npm test`) |
| 🔍 | Passes — verified by code review / audit (not automatable here) |
| 🖐 | Needs a manual check in Chrome with a real LeetCode + GitHub account |
| 🔧 | Was **failing** on `main` before this change and has been fixed |

The *Before* column is the state of `main` at `2d476d2`; *Now* is this branch.

**Totals (118 checks — 81 from the original list (a few overlapping items merged) + 37 added):** 62 passed before · **46 were failing and are now fixed** · 10 had no earlier result (no test suite). **Now: 114 pass** by automated test or audit; 4 can only be confirmed manually in Chrome (7.1, 7.4, 7.7, 11.11), and 3 more (5.1, 6.1, 10.9) also need a live smoke test.

---

### 1. Duplicate Detection & Idempotency

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 1.1 | Same solution submitted multiple times → no duplicate GitHub files | ✅ | ✅ | `push.test.ts` › exact same solution |
| 1.2 | Same Accepted detected many times through DOM mutations → one push | ✅ | ✅ | `detector.test.ts` › mutation storm |
| 1.3 | Duplicate messages from the content script → no duplicate history records | ❌ new "duplicate" row each time | 🔧✅ | `pipeline.test.ts` › re-detecting adds no rows |
| 1.4 | Refreshing the page → solution not uploaded again | ❌ old verdict on a submission page re-triggered a sync | 🔧✅ | `detector.test.ts` › page refreshed on old submission |
| 1.5 | Navigate away and back → no duplicate | ❌ same cause as 1.4 | 🔧✅ | `detector.test.ts` › navigating back |
| 1.6 | Retry after a network failure → no duplicate files / commits | ❌ writes were blindly re-sent → false 422 failure or second commit | 🔧✅ | `push.test.ts` › timeout after/before commit |
| 1.7 | Concurrent processing of the same submission → one GitHub write | ❌ lock keyed on exact text; editor vs API code (whitespace) raced | 🔧✅ | `pipeline.test.ts` › 5 concurrent detections; editor vs GraphQL |
| 1.8 | Works across extension / service-worker restarts | ✅ | ✅ | `pipeline.test.ts` › survives restart (GitHub is the source of truth) |
| 1.9 *(new)* | Line-ending / trailing-whitespace-only differences count as the same solution | ✅ | ✅ | `push.test.ts` |
| 1.10 *(new)* | Re-submitting an older approach is recognised as that approach (no new file) | ❌ | 🔧✅ | `push.test.ts` › re-submitting an older approach |

**Pass condition — one logical solution = one GitHub entry: ✅ met.**

### 2. Comment-Only Changes

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 2.1 | Comment-only update recognised (not a new approach) | ❌ created `solution_2` | 🔧✅ | `code-compare.test.ts`, `push.test.ts` |
| 2.2 | Existing GitHub file updated with the new comments | ❌ | 🔧✅ | `push.test.ts` › same path, new content |
| 2.3 | Original file path preserved | ❌ | 🔧✅ | `push.test.ts` |
| 2.4 | No extra solution file | ❌ | 🔧✅ | `push.test.ts` |
| 2.5 | Sync history shows an **update** | ❌ | 🔧✅ | `pipeline.test.ts` › "updated" (cosmetic) |
| 2.6 | Updated comments actually present on GitHub | ❌ | 🔧✅ | `push.test.ts` (file content asserted) |
| 2.7 | Single-line comment | ❌ | 🔧✅ | `code-compare.test.ts` |
| 2.8 | Multiline / block / docstring comment | ❌ | 🔧✅ | `code-compare.test.ts` (Java `/* */`, `/** */`, Python `"""`) |
| 2.9 | Explanatory comments above an algorithm | ❌ | 🔧✅ | `code-compare.test.ts` |
| 2.10 | Edit or remove an existing comment | ❌ | 🔧✅ | `push.test.ts` › edit / remove comments |
| 2.11 | Comment formatting changes only | ❌ | 🔧✅ | `code-compare.test.ts` |
| 2.12 *(new)* | `//` or `#` **inside a string** is code, not a comment | — | ✅ | `code-compare.test.ts` |
| 2.13 *(new)* | Python: changing indentation that moves a statement out of a loop is **not** comment-only | — | ✅ | `code-compare.test.ts` |
| 2.14 *(new)* | README keeps one section per file after an update | — | ✅ | `push.test.ts` |

**Pass condition — comment-only changes update the existing solution: ✅ met.**

### 3. Different Approach Detection

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 3.1 | Genuinely different algorithm recognised as a separate approach | ✅ (any change did this) | ✅ | `code-compare.test.ts` |
| 3.2 | Separate GitHub file created | ✅ | ✅ | `push.test.ts` › `solution_2.py` |
| 3.3 | Original solution preserved | ✅ | ✅ | `push.test.ts` |
| 3.4 | Distinguishable filename (`solution_2.py`, commit "(v2 approach)") | ✅ | ✅ | `push.test.ts` |
| 3.5 | Both approaches accessible (files + README sections) | ✅ | ✅ | `push.test.ts` |
| 3.6 | Sync history identifies the new approach | ❌ no approach number | 🔧✅ | `pipeline.test.ts` › version 2; dashboard shows "approach 2" |
| 3.7 | Brute force → optimised | ✅ | ✅ | Python + Java fixtures |
| 3.8 | Recursion → DP | ✅ | ✅ | `code-compare.test.ts` |
| 3.9 | Hash map → sorting + two pointers | ✅ | ✅ | `code-compare.test.ts` |
| 3.10 | BFS → DFS | ✅ | ✅ | `code-compare.test.ts` |
| 3.11 *(new)* | Iterative → recursive (C++) | ✅ | ✅ | `code-compare.test.ts` |
| 3.12 *(new)* | Editing approach 2 updates only `solution_2` | ❌ | 🔧✅ | `push.test.ts` |
| 3.13 *(new)* | Two different approaches submitted seconds apart both appear in history | ❌ 15-second rule merged them | 🔧✅ | `pipeline.test.ts` |

**Pass condition — a different approach is kept separately, never overwriting: ✅ met.**

### 4. Same Approach, Modified Implementation

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 4.1 | Renamed variables → update, not new approach | ❌ | 🔧✅ | `push.test.ts`, `code-compare.test.ts` |
| 4.2 | Reformatted code | ❌ | 🔧✅ | same |
| 4.3 | Whitespace / indentation changes | ❌ | 🔧✅ | same |
| 4.4 | Reordered independent statements | ❌ | 🔧✅ | `code-compare.test.ts` (Java reordered) |
| 4.5 | Minor improvement, same algorithm | ❌ | 🔧✅ | `push.test.ts` › minor improvement |

> **How it decides:** comments and whitespace are stripped; user-chosen names are anonymised; the two programs are compared as overlapping 4-token sequences. A score of 0.6 or more counts as the same approach. On the 11 test pairs, same-approach edits scored 0.73–1.00 and different algorithms scored 0.34–0.49. This is a heuristic. A complete rewrite of the same idea may still be saved as a new approach, which is the safe direction because nothing is overwritten.

### 5. GitHub File Integrity

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 5.1 | Correct repository | ✅ | ✅ | `push.test.ts` (config guard) · 🖐 live |
| 5.2 | Correct branch (missing/wrong branch → clear error) | ✅ | ✅ | `push.test.ts` › wrong branch 404 |
| 5.3 | Correct folder structure (all 4 formats) | ✅ | ✅ | `topic-and-paths.test.ts`, `push.test.ts` |
| 5.4 | Correct language extension | ❌ "MS SQL Server" → `.txt` | 🔧✅ | `topic-and-paths.test.ts` (26 languages) |
| 5.5 | Different approach never overwrites existing files | ✅ | ✅ | `push.test.ts` |
| 5.6 | Comment-only updates keep the path | ❌ | 🔧✅ | `push.test.ts` |
| 5.7 | SHA handling correct when updating | ✅ | ✅ | `push.test.ts` › 409 retried with fresh SHA |
| 5.8 | GitHub API errors don't corrupt existing files | ✅ | ✅ | `push.test.ts` › compare failure aborts |
| 5.9 | GitHub content matches the latest accepted code | ❌ edits went to new files; old submission pages could re-sync | 🔧✅ | `push.test.ts`, `detector.test.ts` |
| 5.10 *(new)* | Paths / branch names with special characters are URL-encoded | ❌ | 🔧🔍 | `github-api.ts` |
| 5.11 *(new)* | Empty repository (no commits yet) works | ❌ untested | ✅ | `push.test.ts` |
| 5.12 *(new)* | Very large repo (truncated tree) still dedupes | — | ✅ | `push.test.ts` › probing fallback |

### 6. Submission & Language Handling

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 6.1 | Accepted submissions detected (button and Ctrl/Cmd+Enter) | ✅ | ✅ | `detector.test.ts` · 🖐 live LeetCode DOM |
| 6.2 | Wrong Answer not synced | ✅ | ✅ | `detector.test.ts` |
| 6.3 | Compile errors not synced | ✅ | ✅ | `detector.test.ts` |
| 6.4 | Runtime errors not synced | ✅ | ✅ | `detector.test.ts` (+ TLE, MLE) |
| 6.5 | Different languages for one problem stored separately | ✅ | ✅ | `push.test.ts` |
| 6.6 | Different problems with similar code are not duplicates | ✅ | ✅ | `push.test.ts` (+ `two-sum` vs `two-sum-ii`) |
| 6.7 | Slug and metadata correct | ✅ | ✅ | `pipeline.test.ts` |
| 6.8 | Empty / unavailable code handled safely | ✅ | ✅ | `push.test.ts`, `pipeline.test.ts` |
| 6.9 *(new)* | "Run" (sample tests) never syncs | ✅ | ✅ | `detector.test.ts` |
| 6.10 *(new)* | "Accepted" shown with failing testcases (e.g. 35/65) is rejected | ❌ check read the wrong element | 🔧✅ | `detector.test.ts` |
| 6.11 *(new)* | Stale verdict on screen is ignored until the fresh verdict renders | ❌ every verdict had the same fingerprint | 🔧✅ | `detector.test.ts` |
| 6.12 *(new)* | Code is never taken from a different problem's submission | ✅ (fixed in #23) | ✅ | `leetcode-api.ts` review 🔍 |

### 7. Authentication & Permissions

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 7.1 | Valid PAT works | 🖐 | 🖐 | needs a real token |
| 7.2 | Invalid / expired PAT → clear error, credentials cleared | ✅ | ✅ | `push.test.ts`, `pipeline.test.ts` › 401 |
| 7.3 | Insufficient permissions → clear error | ✅ | ✅ | `push.test.ts` › 403 |
| 7.4 | Private repository works when authorised | 🖐 | 🖐 | repo list uses `affiliation=owner,collaborator` 🔍 |
| 7.5 | PAT never logged or shown in notifications | ✅ | ✅ | `pipeline.test.ts` › token safety + log audit 🔍 |
| 7.6 | PAT only sent to `api.github.com` | ✅ | ✅ | audit of every `fetch` 🔍 |
| 7.7 | Works after browser restart | 🔍 | 🔍🖐 | all state in `chrome.storage.local` |
| 7.8 *(new)* | Token is not stored in history, last-sync or retry queue | ✅ | ✅ | `pipeline.test.ts` |

### 8. Failure Recovery

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 8.1 | Offline → no false success | ✅ | ✅ | `pipeline.test.ts` › offline |
| 8.2 | GitHub rate limits handled | ✅ (body text only) | ✅ | header `X-RateLimit-Remaining: 0` now also detected; `push.test.ts` |
| 8.3 | API timeout → no duplicate writes on retry | ❌ no timeout at all; writes re-sent | 🔧✅ | 20 s request timeout + re-read before retry; `push.test.ts` |
| 8.4 | Failed pushes can be retried | ❌ only by resubmitting on LeetCode | 🔧✅ | **Retry** button on failed dashboard rows; `pipeline.test.ts` |
| 8.5 | Failed pushes never marked successful | ✅ | ✅ | `pipeline.test.ts` |
| 8.6 | Partial failure doesn't overwrite a valid solution | ✅ | ✅ | `push.test.ts` |
| 8.7 | Accurate success/failure notification | ❌ README failure after a saved solution said "sync failed" | 🔧✅ | `pipeline.test.ts` › README failed → success with warning |
| 8.8 *(new)* | A retry that fails again updates the same record (no pile-up) | — | ✅ | `pipeline.test.ts` |
| 8.9 *(new)* | Retrying twice never creates a duplicate file | — | ✅ | `pipeline.test.ts` |
| 8.10 *(new)* | Notifications setting is respected | ❌ toggle was ignored | 🔧✅ | `pipeline.test.ts` |

### 9. Sync History & Dashboard

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 9.1 | One logical sync → one history entry | ❌ | 🔧✅ | `pipeline.test.ts` |
| 9.2 | Comment-only updates shown as updates | ❌ | 🔧✅ | new **Updated** status + filter |
| 9.3 | Different approaches shown as separate solutions | ❌ | 🔧✅ | "approach N" badge |
| 9.4 | Failed attempts distinguishable | ✅ | ✅ | `pipeline.test.ts` |
| 9.5 | History survives restarts | 🔍 | 🔍 | `chrome.storage.local` |
| 9.6 | Dashboard counts match GitHub solution files | ❌ difficulty/language counted failed and duplicate attempts | 🔧✅ | `pipeline.test.ts` › counts match the fake repo |
| 9.7 | No duplicate records from concurrent events | ✅ | ✅ | `pipeline.test.ts` |
| 9.8 *(new)* | Popup and dashboard show the same numbers | ❌ two separate calculations | 🔧✅ | shared `utils/stats.ts` |

### 10. Regression & Build

| # | Check | Before | Now |
|---|---|---|---|
| 10.1 | All existing automated tests pass | — (no test suite existed) | ✅ 150/150, stable over 3 runs |
| 10.2 | Duplicate-detection tests | — | ✅ |
| 10.3 | Comment-only update tests | — | ✅ |
| 10.4 | Different-approach tests | — | ✅ |
| 10.5 | TypeScript typecheck | ✅ | ✅ |
| 10.6 | Production build | ✅ | ✅ |
| 10.7 | Chrome Web Store ZIP generated | ✅ | ✅ |
| 10.8 | ZIP has `manifest.json` at its root | ✅ | ✅ |
| 10.9 | Existing functionality intact | 🖐 | ✅ automated · 🖐 smoke test |

### 11. Topic-wise Folders *(new section)*

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 11.1 | Tags mapped to one folder by priority (most specific wins) | ✅ | ✅ | 13 mapping cases |
| 11.2 | linked-list / searching / sorting / string / array folders | ✅ | ✅ | `push.test.ts` |
| 11.3 | README lists the problem's topics | ✅ | ✅ | `push.test.ts` |
| 11.4 | Problem already in the old flat layout is reused, not copied | ❌ resubmitting made a second copy | 🔧✅ | `push.test.ts` |
| 11.5 | Tag fetch failure doesn't create a copy in `uncategorized/` | ❌ | 🔧✅ | fetch retried once + existing folder lookup |
| 11.6 | LeetCode re-tagging a problem doesn't move or duplicate it | ❌ | 🔧✅ | `push.test.ts` |
| 11.7 | New language joins the problem's existing folder | ❌ | 🔧✅ | `push.test.ts` |
| 11.8 | New problem without tags → `uncategorized/` | ✅ | ✅ | `push.test.ts` |
| 11.9 | `{slug}/{language}`, `{slug}`, `{difficulty}/{slug}` still work | ✅ | ✅ | `topic-and-paths.test.ts` |
| 11.10 | Similar slugs (`two-sum`, `two-sum-ii`) never mixed up | ✅ | ✅ | `push.test.ts` |
| 11.11 | Existing users can switch to the topic layout in Options | ✅ | 🖐 | select `{topic}/{slug}` and save |

### 12. Complexity Analysis & README *(new section)*

| # | Check | Before | Now | Verified by |
|---|---|---|---|---|
| 12.1 | "Test AI Connection" makes a real request | ✅ (#23) | ✅ | verified live against Gemini |
| 12.2 | Analysis only runs with README + analysis enabled | ✅ | ✅ | 🔍 |
| 12.3 | Analysis failure never blocks the solution commit | ✅ | ✅ | runs in parallel; README shows a warning |
| 12.4 | No made-up complexities | ✅ (#23) | ✅ | 🔍 |
| 12.5 | No analysis request when the solution is a duplicate | ❌ | 🔧🔍 | analysis now starts after duplicate detection |
| 12.6 | Analysis key is never written to the repository | ✅ | ✅ | 🔍 |

---

## Release Gate

| Gate | Status |
|---|---|
| 1. Same solution never creates duplicate GitHub entries | ✅ |
| 2. Comment-only changes update the existing file | ✅ |
| 3. A different approach never overwrites the original | ✅ |
| 4. Failed writes never reported as successful | ✅ |
| 5. History and GitHub state stay consistent | ✅ |
| 6. No regressions (automated) | ✅ · 🖐 manual smoke test pending |

## Manual smoke test (Chrome, before publishing)

1. Load `dist/` unpacked; connect GitHub with a fine-grained PAT; choose a private repo and branch.
2. In Options, set Folder Structure to `{topic}/{slug}` and save.
3. Solve an Easy problem → check the file lands in `algorithms/<topic>/<slug>/` with README topics.
4. Submit the same code again → "Already synced", no new commit.
5. Add a comment and submit → same file updated; dashboard shows **Updated**.
6. Submit a brute-force version → `solution_2.<ext>` created; dashboard shows "approach 2".
7. Submit a Wrong Answer → nothing synced.
8. Refresh the submission page → nothing synced.
9. Turn Wi-Fi off, submit → failure notification; turn it on, click **Retry** in the dashboard → synced.
10. Restart Chrome → history and connection still there.

## Known limitations

- "Same approach" is a structural-similarity heuristic (see section 4), not a proof of algorithmic equivalence.
- Languages that share a file extension (Python / Python3, MySQL / PostgreSQL) share solution files.
- Problems already in the repo stay in their current folder; nothing is moved automatically.
- Up to 20 failed submissions (including their code) are kept locally for **Retry**.
