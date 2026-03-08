import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const storageData = {};

const browserMock = {
  runtime: {
    getURL: (resource) => `moz-extension://${resource}`,
    onMessage: { addListener: () => {} }
  },
  tabs: {
    update: async () => {},
    get: async () => ({ url: "about:blank" }),
    query: async () => [{ id: 1, url: "about:blank" }],
    onActivated: { addListener: () => {} },
    onUpdated: { addListener: () => {} }
  },
  windows: {
    WINDOW_ID_NONE: -1,
    onFocusChanged: { addListener: () => {} }
  },
  storage: {
    local: {
      async get(key) {
        if (key === undefined) return { ...storageData };
        if (Array.isArray(key)) {
          return Object.fromEntries(key.map((name) => [name, storageData[name]]));
        }
        if (typeof key === "string") {
          return { [key]: storageData[key] };
        }
        return { ...storageData };
      },
      async set(value) {
        Object.assign(storageData, value);
      }
    },
    onChanged: { addListener: () => {} }
  },
  webRequest: {
    onBeforeRequest: { addListener: () => {} }
  },
  alarms: {
    create: () => {},
    onAlarm: { addListener: () => {} }
  },
  storageSync: {}
};

const context = {
  console,
  setInterval: () => 0,
  clearInterval: () => {},
  URL,
  URLSearchParams,
  Date,
  structuredClone: global.structuredClone,
  module: { exports: {} },
  exports: {},
  browser: browserMock,
  chrome: browserMock,
  FOCUS_GUARD_TEST: true
};

const backgroundPath = path.join(process.cwd(), "src", "background.js");
const backgroundCode = fs.readFileSync(backgroundPath, "utf8");
vm.runInNewContext(backgroundCode, context, { filename: "background.js" });

const bg = context.module.exports;

beforeEach(() => {
  const { state } = bg;
  state.settings.blockList = [];
  state.settings.timeLimits = {};
  state.usage = {};
  state.enforcedLimits = {};
  state.pendingUnblocks = { block: {}, limit: {} };
  storageData.settings = {
    blockList: [],
    timeLimits: {}
  };
  storageData.usage = {};
  storageData.pendingUnblocks = { block: {}, limit: {} };
  storageData.enforcedLimits = {};
});

test("normalizeHost removes protocol and www prefix", () => {
  assert.equal(bg.normalizeHost("https://www.Example.com/path"), "example.com");
});

test("handleBeforeRequest blocks host on manual block list", () => {
  const { state } = bg;
  state.settings.blockList.push("example.com");
  const result = bg.handleBeforeRequest({ url: "https://example.com/", type: "main_frame" });
  assert.ok(result.redirectUrl.includes("blocked/blocked.html"));
  assert.ok(result.redirectUrl.includes("reason=manual"));
});

test("daily limit triggers block after exceeding allowance", async () => {
  await bg.addLimit("focus.com", 1);
  bg.incrementUsage("focus.com", 60);
  bg.incrementUsage("focus.com", 5);
  const result = bg.handleBeforeRequest({ url: "https://focus.com/", type: "main_frame" });
  assert.ok(result.redirectUrl.includes("reason=limit"));
});

test("daily limit applies to subdomains of limited site", async () => {
  await bg.addLimit("example.com", 1);
  bg.incrementUsage("www.example.com", 60);
  const result = bg.handleBeforeRequest({ url: "https://news.example.com/article", type: "main_frame" });
  assert.ok(result.redirectUrl.includes("reason=limit"));
});

test("unblock requires waiting period before removal", async () => {
  const { state, WAIT_PERIOD_MS } = bg;
  state.settings.blockList.push("blocked.com");
  await bg.startUnblock("blocked.com", "block");
  const pendingStarted = state.pendingUnblocks.block["blocked.com"];
  assert.ok(pendingStarted, "Pending unblock entry should be registered");
  state.pendingUnblocks.block["blocked.com"] = Date.now() - WAIT_PERIOD_MS - 1000;
  await bg.completeUnblock("blocked.com", "block");
  assert.equal(state.settings.blockList.includes("blocked.com"), false);
});

test("startUnblock does not reset active countdown", async () => {
  const { state, WAIT_PERIOD_MS } = bg;
  state.settings.blockList.push("reset.com");
  await bg.startUnblock("reset.com", "block");
  await assert.rejects(() => bg.startUnblock("reset.com", "block"), /already running/i);
  state.pendingUnblocks.block["reset.com"] -= WAIT_PERIOD_MS + 1000;
  await bg.startUnblock("reset.com", "block");
});

test("usage reset clears tracking and enforced limits", async () => {
  const { state } = bg;
  await bg.addLimit("focus.com", 1);
  bg.incrementUsage("focus.com", 300);
  await bg.resetDailyUsage();
  assert.equal(Object.keys(state.usage).length, 0);
  assert.equal(Object.keys(state.enforcedLimits).length, 0);
});
