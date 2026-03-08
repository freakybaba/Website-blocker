/* global browser */

const WAIT_PERIOD_MS = 10 * 60 * 1000; // 10 minutes friction period
const TICK_INTERVAL_MS = 1000;

const STORAGE_KEYS = {
  SETTINGS: "settings",
  USAGE: "usage",
  PENDING: "pendingUnblocks",
  ENFORCED: "enforcedLimits"
};

const clone = typeof structuredClone === "function"
  ? (value) => structuredClone(value)
  : (value) => JSON.parse(JSON.stringify(value));

const DEFAULT_SETTINGS = {
  blockList: [],
  timeLimits: {} // host -> minutes
};

const state = {
  settings: clone(DEFAULT_SETTINGS),
  usage: {}, // host -> { date, seconds }
  pendingUnblocks: {
    block: {},
    limit: {}
  },
  enforcedLimits: {}, // host -> true if currently blocked due to limit
  activeTabId: null,
  activeHost: null,
  windowFocused: true,
  tickTimer: null,
  lastSaveTs: 0
};

const browserApi = typeof browser !== "undefined" ? browser : chrome;
const globalScope = typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : {});

async function init() {
  await ensureDefaults();
  await loadStateFromStorage();
  await primeActiveTab();
  attachListeners();
  scheduleDailyReset();
  startTickTimer();
}

async function ensureDefaults() {
  const data = await browserApi.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!data || !data[STORAGE_KEYS.SETTINGS]) {
    await browserApi.storage.local.set({ [STORAGE_KEYS.SETTINGS]: clone(DEFAULT_SETTINGS) });
  }
}

async function loadStateFromStorage() {
  const data = await browserApi.storage.local.get([
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.USAGE,
    STORAGE_KEYS.PENDING,
    STORAGE_KEYS.ENFORCED
  ]);

  if (data[STORAGE_KEYS.SETTINGS]) {
    state.settings = normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
  }
  if (data[STORAGE_KEYS.USAGE]) {
    state.usage = data[STORAGE_KEYS.USAGE];
  }
  if (data[STORAGE_KEYS.PENDING]) {
    state.pendingUnblocks = {
      block: data[STORAGE_KEYS.PENDING].block || {},
      limit: data[STORAGE_KEYS.PENDING].limit || {}
    };
  }
  if (data[STORAGE_KEYS.ENFORCED]) {
    state.enforcedLimits = data[STORAGE_KEYS.ENFORCED];
  }
}

function normalizeSettings(raw) {
  const blockList = Array.isArray(raw.blockList) ? raw.blockList.filter(Boolean) : [];
  const timeLimits = {};
  if (raw.timeLimits && typeof raw.timeLimits === "object") {
    for (const [host, minutes] of Object.entries(raw.timeLimits)) {
      const numeric = Number(minutes);
      if (!Number.isNaN(numeric) && numeric > 0) {
        timeLimits[host] = numeric;
      }
    }
  }
  return { blockList, timeLimits };
}

function attachListeners() {
  browserApi.tabs.onActivated.addListener(handleTabActivated);
  browserApi.windows.onFocusChanged.addListener(handleWindowFocusChange);
  browserApi.tabs.onUpdated.addListener(handleTabUpdated);
  browserApi.runtime.onMessage.addListener(handleMessage);
  browserApi.storage.onChanged.addListener(handleStorageChange);
  browserApi.webRequest.onBeforeRequest.addListener(
    handleBeforeRequest,
    { urls: ["<all_urls>"], types: ["main_frame"] },
    ["blocking"]
  );
  browserApi.alarms.onAlarm.addListener(handleAlarm);
}

async function primeActiveTab() {
  try {
    const tabs = await browserApi.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs.length > 0) {
      state.activeTabId = tabs[0].id;
      await updateActiveHostFromTabId(state.activeTabId);
    }
  } catch (error) {
    console.warn("Failed to prime active tab", error);
  }
}

function startTickTimer() {
  if (state.tickTimer) {
    clearInterval(state.tickTimer);
  }
  state.tickTimer = setInterval(onTick, TICK_INTERVAL_MS);
}

function scheduleDailyReset() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  browserApi.alarms.create("daily-reset", {
    when: next.getTime(),
    periodInMinutes: 24 * 60
  });
}

async function handleTabActivated(activeInfo) {
  state.activeTabId = activeInfo.tabId;
  await updateActiveHostFromTabId(activeInfo.tabId);
}

async function handleTabUpdated(tabId, changeInfo, tab) {
  if (changeInfo.status === "loading" && tabId === state.activeTabId) {
    await updateActiveHostFromUrl(changeInfo.url || tab.url);
  } else if (tabId === state.activeTabId && changeInfo.status === "complete") {
    await updateActiveHostFromUrl(tab.url);
  }
}

async function handleWindowFocusChange(windowId) {
  state.windowFocused = windowId !== browserApi.windows.WINDOW_ID_NONE;
  if (!state.windowFocused) {
    state.activeHost = null;
  } else if (state.activeTabId !== null) {
    await updateActiveHostFromTabId(state.activeTabId);
  }
}

async function updateActiveHostFromTabId(tabId) {
  try {
    const tab = await browserApi.tabs.get(tabId);
    await updateActiveHostFromUrl(tab.url);
  } catch (error) {
    console.warn("Failed to get active tab", error);
    state.activeHost = null;
  }
}

async function updateActiveHostFromUrl(url) {
  const host = extractHost(url);
  if (!host || isExtensionUrl(url)) {
    state.activeHost = null;
    return;
  }
  if (isHostBlocked(host)) {
    await enforceBlock(host, state.activeTabId, getBlockReason(host));
    state.activeHost = null;
    return;
  }
  state.activeHost = host;
}

function onTick() {
  if (!state.windowFocused || !state.activeHost) {
    return;
  }
  incrementUsage(state.activeHost, 1);
}

function incrementUsage(host, seconds) {
  const today = getTodayKey();
  const usageKey = resolveUsageKey(host);
  if (!state.usage[usageKey] || state.usage[usageKey].date !== today) {
    state.usage[usageKey] = { date: today, seconds: 0 };
  }
  state.usage[usageKey].seconds += seconds;
  maybePersistUsage();
  enforceLimitIfNeeded(host);
}

function maybePersistUsage() {
  const now = Date.now();
  if (now - state.lastSaveTs < 15_000) {
    return;
  }
  state.lastSaveTs = now;
  browserApi.storage.local.set({ [STORAGE_KEYS.USAGE]: state.usage }).catch(console.error);
}

function enforceLimitIfNeeded(host) {
  const limitKey = findMatchingLimitKey(host);
  if (!limitKey) {
    return;
  }
  const limitMinutes = state.settings.timeLimits[limitKey];
  if (!limitMinutes) {
    delete state.enforcedLimits[limitKey];
    return;
  }
  const limitSeconds = limitMinutes * 60;
  const usageKey = resolveUsageKey(host);
  const usageSeconds = state.usage[usageKey]?.seconds ?? 0;
  if (usageSeconds >= limitSeconds) {
    state.enforcedLimits[limitKey] = true;
    browserApi.storage.local.set({ [STORAGE_KEYS.ENFORCED]: state.enforcedLimits }).catch(console.error);
    if (state.activeTabId !== null) {
      enforceBlock(host, state.activeTabId, "limit");
    }
  } else {
    delete state.enforcedLimits[limitKey];
  }
}

function handleBeforeRequest(details) {
  const url = details.url;
  if (isExtensionUrl(url)) {
    return {};
  }
  const host = extractHost(url);
  if (!host) {
    return {};
  }
  const reason = getBlockReason(host);
  if (!reason) {
    return {};
  }
  return {
    redirectUrl: buildBlockedUrl(host, reason)
  };
}

async function enforceBlock(host, tabId, reason) {
  if (typeof tabId !== "number") {
    return;
  }
  try {
    await browserApi.tabs.update(tabId, { url: buildBlockedUrl(host, reason) });
  } catch (error) {
    console.warn("Failed to redirect tab", error);
  }
}

function buildBlockedUrl(host, reason) {
  const params = new URLSearchParams({
    host,
    reason,
    limitMinutes: String(determineLimitMinutes(host) ?? "")
  });
  return browserApi.runtime.getURL(`blocked/blocked.html?${params.toString()}`);
}

function getBlockReason(host) {
  if (matchBlockList(host)) {
    return "manual";
  }
  const limitKey = findMatchingLimitKey(host);
  if (limitKey && state.settings.timeLimits[limitKey] && state.enforcedLimits[limitKey]) {
    return "limit";
  }
  const limitMinutes = limitKey ? state.settings.timeLimits[limitKey] : null;
  const usageKey = resolveUsageKey(host);
  const usageSeconds = state.usage[usageKey]?.seconds ?? 0;
  if (limitKey && limitMinutes && usageSeconds >= limitMinutes * 60) {
    state.enforcedLimits[limitKey] = true;
    browserApi.storage.local.set({ [STORAGE_KEYS.ENFORCED]: state.enforcedLimits }).catch(console.error);
    return "limit";
  }
  return null;
}

function matchBlockList(host) {
  return state.settings.blockList.some((entry) => hostsMatch(host, entry));
}

function isHostBlocked(host) {
  return Boolean(getBlockReason(host));
}

function extractHost(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname;
  } catch {
    return null;
  }
}

function hostsMatch(host, entry) {
  if (host === entry) {
    return true;
  }
  return host.endsWith(`.${entry}`);
}

function isExtensionUrl(url) {
  return url.startsWith(browserApi.runtime.getURL(""));
}

function getTodayKey() {
  const now = new Date();
  return now.toISOString().slice(0, 10);
}

function handleStorageChange(changes, area) {
  if (area !== "local") return;
  if (changes[STORAGE_KEYS.SETTINGS]) {
    state.settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
  }
}

async function handleAlarm(alarm) {
  if (alarm.name === "daily-reset") {
    await resetDailyUsage();
  }
}

async function resetDailyUsage() {
  state.usage = {};
  state.enforcedLimits = {};
  await browserApi.storage.local.set({
    [STORAGE_KEYS.USAGE]: state.usage,
    [STORAGE_KEYS.ENFORCED]: state.enforcedLimits
  });
}

function handleMessage(message) {
  switch (message?.type) {
    case "getState":
      return Promise.resolve(exportState());
    case "addBlock":
      return addBlock(message.host);
    case "addLimit":
      return addLimit(message.host, message.minutes);
    case "startUnblock":
      return startUnblock(message.host, message.scope);
    case "completeUnblock":
      return completeUnblock(message.host, message.scope);
    case "clearUsage":
      return clearUsage(message.host);
    default:
      return false;
  }
}

function exportState() {
  return {
    settings: state.settings,
    usage: state.usage,
    pendingUnblocks: state.pendingUnblocks,
    enforcedLimits: state.enforcedLimits,
    now: Date.now(),
    waitPeriodMs: WAIT_PERIOD_MS
  };
}

async function addBlock(host) {
  const normalized = normalizeHost(host);
  if (!normalized) {
    throw new Error("Invalid host");
  }
  if (!state.settings.blockList.includes(normalized)) {
    state.settings.blockList.push(normalized);
    await persistSettings();
  }
  return exportState();
}

async function addLimit(host, minutes) {
  const normalized = normalizeHost(host);
  const numericMinutes = Number(minutes);
  if (!normalized || Number.isNaN(numericMinutes) || numericMinutes <= 0) {
    throw new Error("Invalid limit");
  }
  state.settings.timeLimits[normalized] = numericMinutes;
  await persistSettings();
  return exportState();
}

async function startUnblock(host, scope) {
  const normalized = normalizeHost(host);
  if (!normalized) {
    throw new Error("Invalid host");
  }
  if (!state.pendingUnblocks[scope]) {
    state.pendingUnblocks[scope] = {};
  }
  const now = Date.now();
  const existing = state.pendingUnblocks[scope][normalized];
  if (existing && now - existing < WAIT_PERIOD_MS) {
    throw new Error("Unblock timer already running. Please wait for the countdown to finish.");
  }
  state.pendingUnblocks[scope][normalized] = now;
  await browserApi.storage.local.set({ [STORAGE_KEYS.PENDING]: state.pendingUnblocks });
  return exportState();
}

async function completeUnblock(host, scope) {
  const normalized = normalizeHost(host);
  if (!normalized) {
    throw new Error("Invalid host");
  }
  const startedAt = state.pendingUnblocks[scope]?.[normalized];
  if (!startedAt) {
    throw new Error("Start the unblock timer first.");
  }
  const elapsed = Date.now() - startedAt;
  if (elapsed < WAIT_PERIOD_MS) {
    throw new Error("Unblock timer has not finished.");
  }
  if (scope === "block") {
    state.settings.blockList = state.settings.blockList.filter((entry) => entry !== normalized);
  } else if (scope === "limit") {
    delete state.settings.timeLimits[normalized];
    delete state.enforcedLimits[normalized];
  }
  delete state.pendingUnblocks[scope][normalized];
  await persistSettings();
  await browserApi.storage.local.set({
    [STORAGE_KEYS.PENDING]: state.pendingUnblocks,
    [STORAGE_KEYS.ENFORCED]: state.enforcedLimits
  });
  return exportState();
}

async function clearUsage(host) {
  const usageKey = resolveUsageKey(host);
  if (!usageKey) {
    throw new Error("Invalid host");
  }
  delete state.usage[usageKey];
  delete state.enforcedLimits[usageKey];
  await browserApi.storage.local.set({
    [STORAGE_KEYS.USAGE]: state.usage,
    [STORAGE_KEYS.ENFORCED]: state.enforcedLimits
  });
  return exportState();
}

async function persistSettings() {
  await browserApi.storage.local.set({ [STORAGE_KEYS.SETTINGS]: state.settings });
}

function normalizeHost(input) {
  if (!input) return null;
  let value = input.trim().toLowerCase();
  if (!value) return null;
  if (value.startsWith("http://") || value.startsWith("https://")) {
    try {
      const parsed = new URL(value);
      value = parsed.hostname;
    } catch (error) {
      console.warn("Failed to parse host", error);
      return null;
    }
  }
  value = value.replace(/^www\./, "");
  if (!/^[a-z0-9.-]+$/.test(value)) {
    return null;
  }
  return value;
}

function resolveUsageKey(host) {
  if (!host) {
    return null;
  }
  const rawHost = host.includes("://") ? extractHost(host) : host;
  if (!rawHost) {
    return null;
  }
  const limitKey = findMatchingLimitKey(rawHost);
  if (limitKey) {
    return limitKey;
  }
  return normalizeHost(rawHost) ?? rawHost;
}

function findMatchingLimitKey(host) {
  if (!host) {
    return null;
  }
  for (const key of Object.keys(state.settings.timeLimits)) {
    if (hostsMatch(host, key)) {
      return key;
    }
  }
  return null;
}

function determineLimitMinutes(host) {
  const limitKey = findMatchingLimitKey(host);
  return limitKey ? state.settings.timeLimits[limitKey] : null;
}

if (!globalScope || !globalScope.FOCUS_GUARD_TEST) {
  init().catch((error) => {
    console.error("Failed to initialize FocusGuard background script", error);
  });
}

const testExports = {
  WAIT_PERIOD_MS,
  state,
  normalizeHost,
  hostsMatch,
  matchBlockList,
  extractHost,
  buildBlockedUrl,
  getBlockReason,
  handleBeforeRequest,
  incrementUsage,
  addBlock,
  addLimit,
  startUnblock,
  completeUnblock,
  clearUsage,
  enforceLimitIfNeeded,
  resetDailyUsage,
  resolveUsageKey,
  findMatchingLimitKey,
  determineLimitMinutes
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = testExports;
}
