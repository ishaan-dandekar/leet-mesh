importScripts("backend-config.js");

const HEARTBEAT_ALARM = "leetmesh-heartbeat";
const HEARTBEAT_MINUTES = 2;

async function ensureHeartbeatAlarm() {
  const alarm = await chrome.alarms.get(HEARTBEAT_ALARM);

  if (!alarm) {
    await chrome.alarms.create(HEARTBEAT_ALARM, {
      delayInMinutes: HEARTBEAT_MINUTES,
      periodInMinutes: HEARTBEAT_MINUTES,
      persistAcrossSessions: true,
    });
  }
}

const RECENT_PROBLEM_PAGES_KEY = "recentProblemPages";
const RECENT_PROBLEM_MAX_AGE_MINUTES = 15;
const RECENT_PROBLEM_MAX_AGE_MS =
  RECENT_PROBLEM_MAX_AGE_MINUTES * 60 * 1000;
const PROBLEM_TAGS_CACHE_KEY = "problemTagsCache";
const PROBLEM_TAGS_CACHE_MAX_ENTRIES = 200;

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

async function getRecentProblemVisits() {
  const stored = await chrome.storage.local.get(RECENT_PROBLEM_PAGES_KEY);
  return Array.isArray(stored[RECENT_PROBLEM_PAGES_KEY])
    ? stored[RECENT_PROBLEM_PAGES_KEY]
    : [];
}

async function setRecentProblemVisits(recent) {
  await chrome.storage.local.set({
    [RECENT_PROBLEM_PAGES_KEY]: recent,
  });
}

async function rememberCurrentVisit(tab) {
  const problem = getProblemFromTab(tab);

  if (!problem || typeof tab.id !== "number") {
    return;
  }

  try {
    const window = await chrome.windows.get(tab.windowId);

    // A problem counts as "visited" only when its tab is the visible
    // active tab in the focused browser window.
    if (!tab.active || !window.focused) {
      return;
    }
  } catch {
    return;
  }

  const now = Date.now();
  const recent = await getRecentProblemVisits();

  const next = [
    {
      tabId: tab.id,
      windowId: tab.windowId,
      slug: problem.slug,
      lastVisitedAt: now,
    },
    ...recent.filter((entry) => entry?.tabId !== tab.id),
  ];

  await setRecentProblemVisits(next);
}

async function rememberFocusedProblemTab(windowId) {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    return;
  }

  try {
    const window = await chrome.windows.get(windowId, { populate: true });

    if (!window.focused) {
      return;
    }

    const activeTab = window.tabs?.find((tab) => tab.active);
    if (activeTab) {
      await rememberCurrentVisit(activeTab);
    }
  } catch {
    // Ignore transient window/tab changes.
  }
}

async function pruneRecentProblemVisits(openTabs) {
  const recent = await getRecentProblemVisits();
  const openTabIds = new Set(
    openTabs
      .map((tab) => tab.id)
      .filter((tabId) => typeof tabId === "number"),
  );

  const now = Date.now();
  const next = recent.filter(
    (entry) =>
      typeof entry?.tabId === "number" &&
      typeof entry?.lastVisitedAt === "number" &&
      openTabIds.has(entry.tabId) &&
      now - entry.lastVisitedAt <= RECENT_PROBLEM_MAX_AGE_MS,
  );

  if (next.length !== recent.length) {
    await setRecentProblemVisits(next);
  }

  return next;
}

async function getLastVisitedOpenProblem() {
  const openTabs = await chrome.tabs.query({});
  const problemTabs = openTabs
    .map((tab) => ({
      tab,
      problem: getProblemFromTab(tab),
    }))
    .filter((entry) => entry.problem);

  if (problemTabs.length === 0) {
    return null;
  }

  const recent = await pruneRecentProblemVisits(openTabs);
  const visitByTabId = new Map();

  for (const entry of recent) {
    if (
      typeof entry?.tabId === "number" &&
      typeof entry?.lastVisitedAt === "number"
    ) {
      visitByTabId.set(entry.tabId, entry);
    }
  }

  const now = Date.now();
  const candidates = [];

  for (const { tab, problem } of problemTabs) {
    const visit = visitByTabId.get(tab.id);

    // A tab ID can be reused. Only trust the stored timestamp when it
    // still refers to the same problem slug and window.
    if (
      !visit ||
      visit.slug !== problem.slug ||
      visit.windowId !== tab.windowId
    ) {
      continue;
    }

    const age = now - visit.lastVisitedAt;

    if (age < 0 || age > RECENT_PROBLEM_MAX_AGE_MS) {
      continue;
    }

    candidates.push({
      tab,
      problem,
      lastVisitedAt: visit.lastVisitedAt,
    });
  }

  candidates.sort((a, b) => b.lastVisitedAt - a.lastVisitedAt);

  return candidates[0] || null;
}

async function getCachedProblemTags(slug) {
  const stored = await chrome.storage.local.get(PROBLEM_TAGS_CACHE_KEY);
  const cache = stored[PROBLEM_TAGS_CACHE_KEY];

  if (!cache || typeof cache !== "object") {
    return null;
  }

  const cached = cache[slug];
  if (!Array.isArray(cached?.tags)) {
    return null;
  }

  return cached.tags;
}

async function cacheProblemTags(slug, tags) {
  const stored = await chrome.storage.local.get(PROBLEM_TAGS_CACHE_KEY);
  const cache =
    stored[PROBLEM_TAGS_CACHE_KEY] &&
    typeof stored[PROBLEM_TAGS_CACHE_KEY] === "object"
      ? stored[PROBLEM_TAGS_CACHE_KEY]
      : {};

  cache[slug] = {
    tags: Array.isArray(tags) ? tags : [],
    cachedAt: Date.now(),
  };

  const entries = Object.entries(cache)
    .sort((a, b) => (b[1]?.cachedAt || 0) - (a[1]?.cachedAt || 0))
    .slice(0, PROBLEM_TAGS_CACHE_MAX_ENTRIES);

  await chrome.storage.local.set({
    [PROBLEM_TAGS_CACHE_KEY]: Object.fromEntries(entries),
  });
}

async function getProblemDetails(tab, problem) {
  const result = {
    slug: problem.slug,
    title: problem.title,
    tags: [],
  };

  const cachedTags = await getCachedProblemTags(problem.slug);
  if (cachedTags !== null) {
    result.tags = cachedTags;
    return result;
  }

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

      await cacheProblemTags(problem.slug, result.tags);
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
    "linkedBackendUrl",
    "backendUrl",
  ]);

  if (!stored.linkToken || !stored.leetcodeUsername) {
    return;
  }

  const backendUrl = stored.linkedBackendUrl || stored.backendUrl;
  if (!backendUrl) return;

  let normalizedBackendUrl;
  try {
    normalizedBackendUrl = LeetMeshConfig.normalizeBackendUrl(backendUrl);
  } catch {
    return;
  }

  const permission = LeetMeshConfig.originPermission(normalizedBackendUrl);
  if (!(await chrome.permissions.contains({ origins: [permission] }))) return;

  const lastVisited = await getLastVisitedOpenProblem();
  if (!lastVisited) {
    return;
  }

  const problem = await getProblemDetails(lastVisited.tab, lastVisited.problem);

  try {
    const response = await fetch(
      normalizedBackendUrl + "/api/activity/heartbeat",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          linkToken: stored.linkToken,
          leetcodeUsername: stored.leetcodeUsername,
          problemSlug: problem.slug,
          problemTitle: problem.title,
          problemTags: problem.tags,
        }),
      },
    );

    if (!response.ok) {
      console.warn(
        "LeetMesh heartbeat failed:",
        response.status,
        response.statusText,
      );

      if (response.status === 401) {
        await chrome.storage.local.remove([
          "linkToken",
          "leetcodeUsername",
          "linkedBackendUrl",
          "linkedAt",
        ]);
      }
      return;
    }

    const body = await response.json();
    if (body?.ok && body.leetcodeUsername) {
      await chrome.storage.local.set({
        leetcodeUsername: body.leetcodeUsername,
      });
    }
  } catch {
    // Ignore transient network/navigation failures.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureHeartbeatAlarm().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureHeartbeatAlarm().catch(() => {});
  chrome.windows.getLastFocused({ populate: true })
    .then((window) => rememberFocusedProblemTab(window.id))
    .catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId)
    .then((tab) => rememberCurrentVisit(tab))
    .catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (
    tab.active &&
    (changeInfo.url || changeInfo.status === "complete")
  ) {
    rememberCurrentVisit(tab).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const recent = await getRecentProblemVisits();
  const next = recent.filter((entry) => entry?.tabId !== tabId);

  if (next.length !== recent.length) {
    setRecentProblemVisits(next).catch(() => {});
  }
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  rememberFocusedProblemTab(windowId).catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM) {
    sendHeartbeat().catch(() => {});
  }
});

ensureHeartbeatAlarm().catch(() => {});
