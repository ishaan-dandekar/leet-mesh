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

const RECENT_PROBLEM_PAGES_KEY = "recentProblemPages";
const MAX_RECENT_PROBLEM_PAGES = 20;

function getProblemFromTab(tab) {
  const url = tab?.url;
  if (!url?.startsWith("https://leetcode.com/problems/")) {
    return null;
  }

  try {
    const parsedUrl = new URL(url);
    const match = parsedUrl.pathname.match(/^\/problems\/([^/]+)/);

    if (!match) {
      return null;
    }

    return {
      slug: match[1],
      title:
        tab.title?.replace(/\s*-\s*LeetCode.*$/i, "").trim() ||
        match[1],
    };
  } catch {
    return null;
  }
}

async function rememberProblemTab(tab) {
  const problem = getProblemFromTab(tab);
  if (!problem || typeof tab.id !== "number") {
    return;
  }

  const stored = await chrome.storage.local.get(RECENT_PROBLEM_PAGES_KEY);
  const recent = Array.isArray(stored[RECENT_PROBLEM_PAGES_KEY])
    ? stored[RECENT_PROBLEM_PAGES_KEY]
    : [];

  const next = [
    {
      tabId: tab.id,
      windowId: tab.windowId,
      slug: problem.slug,
      title: problem.title,
      lastVisitedAt: Date.now(),
    },
    ...recent.filter((entry) => entry?.tabId !== tab.id),
  ].slice(0, MAX_RECENT_PROBLEM_PAGES);

  await chrome.storage.local.set({
    [RECENT_PROBLEM_PAGES_KEY]: next,
  });
}

async function removeProblemTab(tabId) {
  const stored = await chrome.storage.local.get(RECENT_PROBLEM_PAGES_KEY);
  const recent = Array.isArray(stored[RECENT_PROBLEM_PAGES_KEY])
    ? stored[RECENT_PROBLEM_PAGES_KEY]
    : [];

  const next = recent.filter((entry) => entry?.tabId !== tabId);

  if (next.length !== recent.length) {
    await chrome.storage.local.set({
      [RECENT_PROBLEM_PAGES_KEY]: next,
    });
  }
}

async function rememberActiveTabInWindow(windowId) {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    return;
  }

  try {
    const tabs = await chrome.tabs.query({
      active: true,
      windowId,
    });

    if (tabs[0]) {
      await rememberProblemTab(tabs[0]);
    }
  } catch {
    // Ignore transient window/tab changes.
  }
}

async function getLastVisitedOpenProblem() {
  const stored = await chrome.storage.local.get(RECENT_PROBLEM_PAGES_KEY);
  const recent = Array.isArray(stored[RECENT_PROBLEM_PAGES_KEY])
    ? stored[RECENT_PROBLEM_PAGES_KEY]
    : [];

  const validEntries = [];
  let firstOpenProblem = null;

  for (const entry of recent) {
    if (typeof entry?.tabId !== "number") {
      continue;
    }

    try {
      const tab = await chrome.tabs.get(entry.tabId);
      const problem = getProblemFromTab(tab);

      if (!problem) {
        continue;
      }

      validEntries.push({
        tabId: tab.id,
        windowId: tab.windowId,
        slug: problem.slug,
        title: problem.title,
        lastVisitedAt: entry.lastVisitedAt || 0,
      });

      if (!firstOpenProblem) {
        firstOpenProblem = {
          tab,
          problem,
        };
      }
    } catch {
      // The tab was closed or is no longer accessible.
    }
  }

  if (validEntries.length !== recent.length) {
    await chrome.storage.local.set({
      [RECENT_PROBLEM_PAGES_KEY]: validEntries,
    });
  }

  return firstOpenProblem;
}

async function getProblemDetails(tab, problem) {
  const result = {
    slug: problem.slug,
    title: problem.title,
    tags: [],
  };

  if (!tab?.id) {
    return result;
  }

  try {
    const details = await chrome.tabs.sendMessage(tab.id, {
      type: "getCurrentProblemDetails",
    });

    if (details?.ok && details.problem) {
      result.title = details.problem.title || result.title;
      result.tags = Array.isArray(details.problem.tags)
        ? details.problem.tags
        : [];
    }
  } catch {
    // Tags are optional; the heartbeat can still be sent.
  }

  return result;
}

async function sendHeartbeat() {
  const stored = await chrome.storage.local.get([
    "linkToken",
    "leetcodeUsername",
  ]);

  if (!stored.linkToken || !stored.leetcodeUsername) {
    return;
  }

  const lastVisited = await getLastVisitedOpenProblem();
  if (!lastVisited) {
    return;
  }

  const problem = await getProblemDetails(lastVisited.tab, lastVisited.problem);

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
  chrome.windows.getLastFocused({ populate: false })
    .then((window) => rememberActiveTabInWindow(window.id))
    .catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId)
    .then((tab) => rememberProblemTab(tab))
    .catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (
    tab.active &&
    (changeInfo.url || changeInfo.status === "complete")
  ) {
    rememberProblemTab(tab).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  removeProblemTab(tabId).catch(() => {});
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  rememberActiveTabInWindow(windowId).catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM) {
    sendHeartbeat().catch(() => {});
  }
});

ensureHeartbeatAlarm().catch(() => {});
