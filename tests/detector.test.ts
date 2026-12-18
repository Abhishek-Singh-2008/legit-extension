// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { watchSubmissionResult, parseSubmissionStatus } from "@/content/submission-detector";

// Real timers: happy-dom delivers MutationObserver records asynchronously.
const flush = (ms = 800) => new Promise((r) => setTimeout(r, ms));
/** Wait until a spy reaches `n` calls (positive assertions), then settle. */
const calledTimes = async (spy: ReturnType<typeof vi.fn>, n: number) => {
  await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(n), { timeout: 3000, interval: 50 });
  await flush(400); // and make sure no extra call follows
  expect(spy).toHaveBeenCalledTimes(n);
};

function page(result?: { status: string; passed?: string; when?: string }) {
  document.body.innerHTML = `
    <div id="editor" class="monaco-editor"><span>// Accepted in a comment</span></div>
    <button data-e2e-locator="console-run-button">Run</button>
    <button data-e2e-locator="console-submit-button">Submit</button>
    <div id="panel">${result ? verdict(result) : ""}</div>`;
}

function verdict({ status, passed = "61 / 61", when = "Dec 19, 2026 10:00" }: { status: string; passed?: string; when?: string }) {
  return `<div data-e2e-locator="submission-result-wrap" class="flex">
      <span data-e2e-locator="submission-result">${status}</span>
      <div>${passed} testcases passed</div><div>submitted at ${when}</div>
    </div>`;
}

function showVerdict(v: { status: string; passed?: string; when?: string }) {
  document.getElementById("panel")!.innerHTML = verdict(v);
}

const click = (sel: string) =>
  document.querySelector<HTMLElement>(sel)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

let stop: () => void = () => {};
const onAccepted = vi.fn();
const onRejected = vi.fn();

beforeEach(() => {
  onAccepted.mockReset();
  onRejected.mockReset();
  history.replaceState(null, "", "/problems/two-sum/");
});
afterEach(() => stop());

const start = () => {
  stop = watchSubmissionResult({ onAccepted, onRejected });
};

describe("6. verdict handling", () => {
  it("Accepted after Submit → onAccepted exactly once", async () => {
    page();
    start();
    click('[data-e2e-locator="console-submit-button"]');
    showVerdict({ status: "Accepted" });
    await calledTimes(onAccepted, 1);
  });

  it.each(["Wrong Answer", "Compile Error", "Runtime Error", "Time Limit Exceeded", "Memory Limit Exceeded"])(
    "%s → never synced",
    async (status) => {
      page();
      start();
      click('[data-e2e-locator="console-submit-button"]');
      showVerdict({ status, passed: "3 / 61" });
      await flush();
      expect(onAccepted).not.toHaveBeenCalled();
      expect(onRejected).toHaveBeenCalledTimes(1);
    }
  );

  it("Accepted label with failing testcases (35 / 65) is not treated as accepted", async () => {
    page();
    start();
    click('[data-e2e-locator="console-submit-button"]');
    showVerdict({ status: "Accepted", passed: "35 / 65" });
    await flush();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("Run (test cases only) never syncs", async () => {
    page();
    start();
    click('[data-e2e-locator="console-run-button"]');
    showVerdict({ status: "Accepted" });
    await flush();
    expect(onAccepted).not.toHaveBeenCalled();
  });
});

describe("1. no repeated pushes from the page", () => {
  it("DOM mutation storm after one Accepted → still one callback", async () => {
    page();
    start();
    click('[data-e2e-locator="console-submit-button"]');
    showVerdict({ status: "Accepted" });
    for (let i = 0; i < 20; i++) {
      document.getElementById("panel")!.appendChild(document.createElement("span"));
      await flush(30);
    }
    await calledTimes(onAccepted, 1);
  });

  it("page loaded/refreshed on an old Accepted submission page → no sync", async () => {
    history.replaceState(null, "", "/problems/two-sum/submissions/1234567/");
    page({ status: "Accepted" });
    start();
    await flush(1200);
    document.getElementById("panel")!.appendChild(document.createElement("div"));
    await flush();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("navigating back to a problem with an old verdict on screen → no sync", async () => {
    page({ status: "Accepted" });
    start();
    history.pushState(null, "", "/problems/two-sum/submissions/999/");
    document.getElementById("panel")!.appendChild(document.createElement("div"));
    await flush(1000);
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("the stale verdict shown before Submit is ignored until the fresh one renders", async () => {
    page({ status: "Accepted", when: "Dec 18, 2026 09:00" });
    start();
    click('[data-e2e-locator="console-submit-button"]');
    document.getElementById("panel")!.appendChild(document.createElement("div"));
    await flush();
    expect(onAccepted).not.toHaveBeenCalled();
    showVerdict({ status: "Accepted", when: "Dec 19, 2026 10:00" });
    await calledTimes(onAccepted, 1);
  });

  it("two separate submits → two callbacks (each is a real submission)", async () => {
    page();
    start();
    click('[data-e2e-locator="console-submit-button"]');
    showVerdict({ status: "Accepted", when: "10:00" });
    await flush();
    click('[data-e2e-locator="console-submit-button"]');
    showVerdict({ status: "Accepted", when: "10:05" });
    await calledTimes(onAccepted, 2);
  });

  it("Ctrl+Enter submit is detected", async () => {
    page();
    start();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    showVerdict({ status: "Accepted" });
    await calledTimes(onAccepted, 1);
  });
});

describe("status parsing", () => {
  it.each([
    ["Accepted", "Accepted"],
    ["Accepted 61 / 61 testcases passed", "Accepted"],
    ["Wrong Answer", "Wrong Answer"],
    ["Compile Error", "Compile Error"],
    ["Hello", null],
  ])("%s → %s", (t, s) => {
    expect(parseSubmissionStatus(t)).toBe(s);
  });
});
