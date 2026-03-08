const browserApi = typeof browser !== "undefined" ? browser : chrome;

const DEFAULT_WAIT_PERIOD_MS = 10 * 60 * 1000;
let waitPeriodMs = DEFAULT_WAIT_PERIOD_MS;

const els = {};
const state = {
  snapshot: null,
  lastUpdatedAt: 0
};
let refreshInFlight = false;
let pendingRefresh = false;

document.addEventListener("DOMContentLoaded", () => {
  cacheElements();
  bindEvents();
  setupAutoRefresh();
  triggerRefresh();
  setInterval(updateCountdownDisplays, 1000);
});

function cacheElements() {
  els.blockForm = document.getElementById("block-form");
  els.blockHost = document.getElementById("block-host");
  els.blockItems = document.getElementById("block-items");

  els.limitForm = document.getElementById("limit-form");
  els.limitHost = document.getElementById("limit-host");
  els.limitMinutes = document.getElementById("limit-minutes");
  els.limitItems = document.getElementById("limit-items");

  els.usageSection = document.getElementById("usage-section");
  els.usageEmpty = document.getElementById("usage-empty");
  els.usageItems = document.getElementById("usage-items");

  els.status = document.getElementById("status");
}

function bindEvents() {
  els.blockForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const host = els.blockHost.value.trim();
    if (!host) return;
    try {
      await browserApi.runtime.sendMessage({ type: "addBlock", host });
      els.blockHost.value = "";
      setStatus(`Added ${host} to block list.`);
      await refreshState();
    } catch (error) {
      handleError(error);
    }
  });

  els.limitForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const host = els.limitHost.value.trim();
    const minutes = els.limitMinutes.value.trim();
    if (!host || !minutes) return;
    try {
      await browserApi.runtime.sendMessage({
        type: "addLimit",
        host,
        minutes: Number(minutes)
      });
      setStatus(`Set ${minutes} minute limit for ${host}.`);
      els.limitHost.value = "";
      els.limitMinutes.value = "";
      await refreshState();
    } catch (error) {
      handleError(error);
    }
  });
}

function setupAutoRefresh() {
  if (browserApi?.storage?.onChanged) {
    browserApi.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.settings || changes.usage || changes.pendingUnblocks || changes.enforcedLimits) {
        triggerRefresh();
      }
    });
  }
  setInterval(() => {
    const elapsed = Date.now() - state.lastUpdatedAt;
    if (elapsed > 4000) {
      triggerRefresh();
    }
  }, 4000);
}

function triggerRefresh() {
  refreshState().catch(handleError);
}

async function refreshState() {
  if (refreshInFlight) {
    pendingRefresh = true;
    return;
  }
  refreshInFlight = true;
  const snapshot = await browserApi.runtime.sendMessage({ type: "getState" });
  state.snapshot = snapshot;
  waitPeriodMs = snapshot.waitPeriodMs ?? DEFAULT_WAIT_PERIOD_MS;
  state.lastUpdatedAt = Date.now();
  render();
  refreshInFlight = false;
  if (pendingRefresh) {
    pendingRefresh = false;
    triggerRefresh();
  }
}

function render() {
  if (!state.snapshot) return;
  renderBlockList();
  renderLimitList();
  renderUsage();
}

function renderBlockList() {
  const { settings, pendingUnblocks } = state.snapshot;
  els.blockItems.innerHTML = "";
  if (!settings.blockList.length) {
    const empty = document.createElement("li");
    empty.className = "item";
    empty.textContent = "No sites blocked yet.";
    els.blockItems.appendChild(empty);
    return;
  }

  settings.blockList.sort().forEach((host) => {
    const li = document.createElement("li");
    li.className = "item";

    const content = document.createElement("div");
    content.className = "item-content";
    content.innerHTML = `<strong>${host}</strong><span>Access fully blocked.</span>`;
    li.appendChild(content);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const pendingTs = pendingUnblocks.block?.[host] ?? null;
    const countdown = createCountdownElement(host, "block", pendingTs);
    if (countdown) {
      actions.appendChild(countdown);
    }

    actions.appendChild(createUnblockButton(host, "block", pendingTs));
    li.appendChild(actions);

    els.blockItems.appendChild(li);
  });
}

function renderLimitList() {
  const { settings, pendingUnblocks, usage } = state.snapshot;
  els.limitItems.innerHTML = "";
  const hosts = Object.keys(settings.timeLimits);
  if (!hosts.length) {
    const empty = document.createElement("li");
    empty.className = "item";
    empty.textContent = "No usage limits configured.";
    els.limitItems.appendChild(empty);
    return;
  }
  hosts.sort().forEach((host) => {
    const limit = settings.timeLimits[host];
    const usedSeconds = usage?.[host]?.seconds ?? 0;
    const usageText = `${Math.floor(usedSeconds / 60)}m ${usedSeconds % 60}s today`;

    const li = document.createElement("li");
    li.className = "item";

    const content = document.createElement("div");
    content.className = "item-content";
    content.innerHTML = `<strong>${host}</strong><span>Daily limit: ${limit} minute(s). Used: ${usageText}.</span>`;
    li.appendChild(content);

    const actions = document.createElement("div");
    actions.className = "item-actions";

    const pendingTs = pendingUnblocks.limit?.[host] ?? null;
    const countdown = createCountdownElement(host, "limit", pendingTs);
    if (countdown) {
      actions.appendChild(countdown);
    }

    actions.appendChild(createUnblockButton(host, "limit", pendingTs));
    li.appendChild(actions);

    els.limitItems.appendChild(li);
  });
}

function renderUsage() {
  const { usage } = state.snapshot;
  const hosts = Object.keys(usage || {});
  els.usageItems.innerHTML = "";
  if (!hosts.length) {
    els.usageEmpty.hidden = false;
    return;
  }
  els.usageEmpty.hidden = true;
  hosts.sort().forEach((host) => {
    const usedSeconds = usage[host]?.seconds ?? 0;
    const li = document.createElement("li");
    li.className = "item";

    const content = document.createElement("div");
    content.className = "item-content";
    content.innerHTML = `<strong>${host}</strong><span>${formatDuration(usedSeconds)} used today.</span>`;

    const actions = document.createElement("div");
    actions.className = "item-actions";
    const clearBtn = document.createElement("button");
    clearBtn.className = "secondary";
    clearBtn.textContent = "Reset Usage";
    clearBtn.addEventListener("click", async () => {
      try {
        await browserApi.runtime.sendMessage({ type: "clearUsage", host });
        setStatus(`Cleared usage for ${host}.`);
        await refreshState();
      } catch (error) {
        handleError(error);
      }
    });
    actions.appendChild(clearBtn);

    li.appendChild(content);
    li.appendChild(actions);
    els.usageItems.appendChild(li);
  });
}

function createUnblockButton(host, scope, pendingTs) {
  const button = document.createElement("button");
  if (!pendingTs) {
    button.textContent = "Start Unblock Timer";
    button.addEventListener("click", async () => {
      try {
        await browserApi.runtime.sendMessage({ type: "startUnblock", host, scope });
        setStatus(`Unblock timer started for ${host}. Wait 10 minutes before confirming.`);
        await refreshState();
      } catch (error) {
        handleError(error);
      }
    });
  } else if (Date.now() - pendingTs >= waitPeriodMs) {
    button.textContent = "Confirm Unblock";
    button.addEventListener("click", async () => {
      try {
        await browserApi.runtime.sendMessage({ type: "completeUnblock", host, scope });
        setStatus(`${host} removed.`);
        await refreshState();
      } catch (error) {
        handleError(error);
      }
    });
  } else {
    button.textContent = "Waiting…";
    button.disabled = true;
  }
  return button;
}

function createCountdownElement(host, scope, pendingTs) {
  if (!pendingTs) return null;
  const span = document.createElement("span");
  span.className = "countdown";
  span.dataset.host = host;
  span.dataset.scope = scope;
  updateCountdownSpan(span, pendingTs);
  return span;
}

function updateCountdownDisplays() {
  const nodes = document.querySelectorAll(".countdown");
  nodes.forEach((span) => {
    const host = span.dataset.host;
    const scope = span.dataset.scope;
    const pendingTs = state.snapshot?.pendingUnblocks?.[scope]?.[host];
    if (!pendingTs) {
      span.remove();
      return;
    }
    updateCountdownSpan(span, pendingTs);
  });
}

function updateCountdownSpan(span, pendingTs) {
  const remaining = waitPeriodMs - (Date.now() - pendingTs);
  if (remaining <= 0) {
    span.textContent = "Ready to confirm.";
    span.classList.add("ready");
  } else {
    span.textContent = `Ready in ${formatDuration(Math.ceil(remaining / 1000))}`;
    span.classList.remove("ready");
  }
}

function formatDuration(totalSeconds) {
  const seconds = Number(totalSeconds) || 0;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m ${remainingSeconds}s`;
}

function setStatus(text) {
  els.status.textContent = text;
}

function handleError(error) {
  console.error(error);
  setStatus(error?.message ?? "Unexpected error.");
}
