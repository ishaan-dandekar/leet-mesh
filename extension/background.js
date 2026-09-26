const WORKER_URL = "https://leetmesh.ishaan-dandekar.workers.dev";
const HEARTBEAT_ALARM = "leetmesh-heartbeat";
const HEARTBEAT_MINUTES = 2;

async function ensureHeartbeatAlarm() {
  const alarm = await chrome.alarms.get(HEARTBEAT_ALARM);

  if (!alarm) {
    await chrome.alarms.create(HEARTBEAT_ALARM, {
      delayInMinutes: HEARTBEAT_MINUTES,
      periodInMinutes: HEARTBEAT_MINUTES,
    });
  }
}

async function sendHeartbeat() {
  const stored = await chrome.storage.local.get([
    "linkToken",
    "leetcodeUsername",
  ]);

  if (!stored.linkToken || !stored.leetcodeUsername) {
    return;
  }

  const tabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });

  const tab = tabs[0];

  if (!tab?.id || !tab.url?.startsWith("https://leetcode.com/problems/")) {
    return;
  }

  const match = new URL(tab.url).pathname.match(/^\/problems\/([^/]+)/);

  if (!match) {
    return;
  }

  const problem = {
    slug: match[1],
    title: tab.title?.replace(/\s*-\s*LeetCode.*$/i, "").trim() || match[1],
    tags: [],
  };

  try {
    const details = await chrome.tabs.sendMessage(tab.id, {
      type: "getCurrentProblemDetails",
    });

    if (details?.ok && details.problem) {
      problem.title = details.problem.title || problem.title;
      problem.tags = Array.isArray(details.problem.tags)
        ? details.problem.tags
        : [];
    }
  } catch {
    // Tags are optional; the heartbeat can still be sent.
  }

  try {
    await fetch(WORKER_URL + "/api/activity/heartbeat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        linkToken: stored.linkToken,
        problemSlug: problem.slug,
        problemTitle: problem.title,
        problemTags: problem.tags,
      }),
    });
  } catch {
    // Ignore transient network/navigation failures.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureHeartbeatAlarm().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureHeartbeatAlarm().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM) {
    sendHeartbeat().catch(() => {});
  }
});

ensureHeartbeatAlarm().catch(() => {});
