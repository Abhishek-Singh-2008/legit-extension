// In-memory GitHub repository implementing GitHubApiClient, with failure injection.

import type { GitHubApiClient, RepoTreeEntry } from "@/github/github-api";
import type { GitHubCommitResponse, GitHubFileContents } from "@/types/github";
import { GitHubApiError, NetworkError } from "@/utils/errors";

type Op = "getTree" | "getFile" | "createFile" | "updateFile";

export interface InjectedFailure {
  op: Op;
  /** Only fail calls on this path (getFile/createFile/updateFile) */
  path?: string | RegExp;
  /** Throw this error */
  error: () => Error;
  /** Apply the write BEFORE throwing (response lost after commit) */
  commitThenFail?: boolean;
  /** How many matching calls fail (default 1) */
  times?: number;
}

function b64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export class FakeGitHub implements GitHubApiClient {
  files = new Map<string, { content: string; sha: string }>();
  commits: Array<{ path: string; message: string }> = [];
  calls: Array<{ op: Op; path?: string }> = [];
  failures: InjectedFailure[] = [];
  truncatedTree = false;
  private shaCounter = 0;

  seed(path: string, content: string): void {
    this.files.set(path, { content, sha: `seed${++this.shaCounter}` });
  }

  fail(f: InjectedFailure): void {
    this.failures.push({ times: 1, ...f });
  }

  get writes(): number {
    return this.commits.length;
  }

  private maybeFail(op: Op, path?: string): InjectedFailure | undefined {
    const f = this.failures.find(
      (x) =>
        x.op === op &&
        (x.times ?? 1) > 0 &&
        (!x.path || (typeof x.path === "string" ? x.path === path : path !== undefined && x.path.test(path)))
    );
    if (f) f.times = (f.times ?? 1) - 1;
    return f;
  }

  async getAuthenticatedUser(): Promise<never> {
    throw new Error("not used");
  }
  async getUserRepos(): Promise<never> {
    throw new Error("not used");
  }
  async getRepository(): Promise<never> {
    throw new Error("not used");
  }
  async getBranches(): Promise<never> {
    throw new Error("not used");
  }

  async getTree(): Promise<{ entries: RepoTreeEntry[]; truncated: boolean }> {
    this.calls.push({ op: "getTree" });
    const f = this.maybeFail("getTree");
    if (f) throw f.error();
    const entries: RepoTreeEntry[] = [...this.files.entries()].map(([path, v]) => ({
      path,
      type: "blob",
      sha: v.sha,
    }));
    return { entries, truncated: this.truncatedTree };
  }

  async getFile(_repo: string, path: string): Promise<GitHubFileContents | null> {
    this.calls.push({ op: "getFile", path });
    const f = this.maybeFail("getFile", path);
    if (f) throw f.error();
    const file = this.files.get(path);
    if (!file) return null;
    return {
      type: "file",
      name: path.split("/").pop() ?? path,
      path,
      sha: file.sha,
      size: file.content.length,
      content: b64(file.content),
      encoding: "base64",
      html_url: `https://github.com/o/r/blob/main/${path}`,
    };
  }

  private write(path: string, content: string, message: string): GitHubCommitResponse {
    const sha = `sha${++this.shaCounter}`;
    this.files.set(path, { content, sha });
    this.commits.push({ path, message });
    return {
      content: { name: path, path, sha, html_url: `https://github.com/o/r/blob/main/${path}` },
      commit: { sha, message, html_url: `https://github.com/o/r/commit/${sha}` },
    };
  }

  async createFile(_repo: string, path: string, content: string, message: string): Promise<GitHubCommitResponse> {
    this.calls.push({ op: "createFile", path });
    const f = this.maybeFail("createFile", path);
    if (f && !f.commitThenFail) throw f.error();
    if (this.files.has(path)) throw new GitHubApiError(422, '"sha" wasn\'t supplied.');
    const res = this.write(path, content, message);
    if (f) throw f.error();
    return res;
  }

  async updateFile(
    _repo: string,
    path: string,
    content: string,
    message: string,
    sha: string
  ): Promise<GitHubCommitResponse> {
    this.calls.push({ op: "updateFile", path });
    const f = this.maybeFail("updateFile", path);
    if (f && !f.commitThenFail) throw f.error();
    const cur = this.files.get(path);
    if (!cur) throw new GitHubApiError(404, "Not Found");
    if (cur.sha !== sha) throw new GitHubApiError(409, "does not match");
    const res = this.write(path, content, message);
    if (f) throw f.error();
    return res;
  }

  /** Solution files (not README) currently in the repo. */
  solutionPaths(): string[] {
    return [...this.files.keys()].filter((p) => !p.endsWith("README.md")).sort();
  }
}

export const timeout = () => new NetworkError("request timed out after 20s");
export const offline = () => new NetworkError("Failed to fetch");
export const http = (status: number, body = "") => () => new GitHubApiError(status, body);
