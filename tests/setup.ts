// In-memory chrome.* mock shared by all tests.
import { beforeEach, vi } from "vitest";

const store: Record<string, unknown> = {};

const chromeMock = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        if (keys == null) return structuredClone(store);
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) if (k in store) out[k] = structuredClone(store[k]);
        return out;
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) {
          if (v === undefined) delete store[k];
          else store[k] = structuredClone(v);
        }
      }),
      clear: vi.fn(async () => {
        for (const k of Object.keys(store)) delete store[k];
      }),
    },
  },
  notifications: { create: vi.fn() },
  runtime: {
    onMessage: { addListener: vi.fn() },
    onInstalled: { addListener: vi.fn() },
    OnInstalledReason: { INSTALL: "install" },
    getURL: (p: string) => p,
  },
  tabs: { create: vi.fn() },
};

(globalThis as unknown as { chrome: typeof chromeMock }).chrome = chromeMock;

beforeEach(async () => {
  await chromeMock.storage.local.clear();
  chromeMock.notifications.create.mockClear();
});
