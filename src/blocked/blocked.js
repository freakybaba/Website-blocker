const browserApi = typeof browser !== "undefined" ? browser : chrome;

const params = new URLSearchParams(window.location.search);
const host = params.get("host") || "this site";
const reason = params.get("reason") || "manual";
const limitMinutes = params.get("limitMinutes");

const reasons = {
  manual: `Access to ${host} is blocked by your FocusGuard block list.`,
  limit: `You hit today’s time limit for ${host}. The block will lift after midnight.`
};

const reasonEl = document.getElementById("reason");
reasonEl.textContent = reasons[reason] ?? reasons.manual;
if (reason === "limit" && limitMinutes) {
  reasonEl.textContent += ` (${limitMinutes} minute limit reached.)`;
}

document.getElementById("open-settings").addEventListener("click", () => {
  window.open(browserApi.runtime.getURL("options/options.html"), "_blank");
});

document.getElementById("close-tab").addEventListener("click", () => {
  window.close();
});
