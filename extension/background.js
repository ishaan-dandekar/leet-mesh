importScripts("backend-config.js", "link-session.js");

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
const MAX_CONCURRENT_HEARTBEATS = 4;
const ACCOUNT_CHECK_MAX_AGE_MS = 5000;
let visitsWrite = Promise.resolve();
let activeHeartbeat;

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

function updateRecentProblemVisits(update) {
  const result = visitsWrite.then(async () => {
    const recent = await getRecentProblemVisits();
    const next = update(recent);
    if (next !== recent) await setRecentProblemVisits(next);
    return next;
  });
  visitsWrite = result.catch(() => {});
  return result;
}

async function rememberCurrentVisit(tab) {
  const observedAt = Date.now();
  const problem = getProblemFromTab(tab);

  if (!problem || typeof tab.id !== "number") {
    return;
  }

  // A visit starts while its tab is visible. Remember the account at that
  // time so signing into another account cannot expose an old visit to it.
  if (!tab.active || !(await chrome.windows.get(tab.windowId)).focused) return;
  const communities = Object.values(await LeetMeshSession.getCommunities())
    .filter((entry) => entry.session && !entry.session.revoked && entry.sharingSince !== null);
  if (!communities.length) return;
  const username = await LeetMeshSession.signedInUsername(tab.id);
  if (!username || !communities.some(({ session }) => !session.leetcodeUsername || session.leetcodeUsername === username)) return;

  const current = await chrome.tabs.get(tab.id);
  if (!current.active || current.windowId !== tab.windowId || current.url !== tab.url ||
    !(await chrome.windows.get(tab.windowId)).focused) return;

  const visit = {
    tabId: tab.id,
    windowId: tab.windowId,
    slug: problem.slug,
    lastVisitedAt: observedAt,
    leetcodeUsername: username,
  };
  await updateRecentProblemVisits((recent) => {
    if (recent.some((entry) => entry?.tabId === tab.id && entry.lastVisitedAt > observedAt)) return recent;
    return [visit, ...recent.filter((entry) => entry?.tabId !== tab.id)];
  });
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

function pruneRecentProblemVisits() {
  return updateRecentProblemVisits((recent) => {
    const now = Date.now();
    const next = recent.filter((entry) => (
      typeof entry?.tabId === "number" &&
      typeof entry.leetcodeUsername === "string" &&
      Number.isFinite(entry.lastVisitedAt) && entry.lastVisitedAt <= now &&
      now - entry.lastVisitedAt <= RECENT_PROBLEM_MAX_AGE_MS
    ));
    return next.length === recent.length ? recent : next;
  });
}

async function getLastVisitedOpenProblem(recent) {
  const openTabs = await chrome.tabs.query({});
  const byId = new Map(openTabs.map((tab) => [tab.id, tab]));
  const newestFirst = [...recent].sort((a, b) => b.lastVisitedAt - a.lastVisitedAt);
  for (const visit of newestFirst) {
    const tab = byId.get(visit.tabId);
    const problem = getProblemFromTab(tab);
    // A tab ID can be reused. Check the original problem and window.
    if (problem?.slug === visit.slug && tab?.windowId === visit.windowId) {
      return { tab, problem, lastVisitedAt: visit.lastVisitedAt, leetcodeUsername: visit.leetcodeUsername };
    }
  }
  return null;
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

    if (details?.ok && details.problem?.slug === problem.slug) {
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

async function sameProblemTab(tab, problem) {
  const currentTab = await chrome.tabs.get(tab.id);
  return currentTab.windowId === tab.windowId && getProblemFromTab(currentTab)?.slug === problem.slug;
}

async function accountMatchesVisit(visit) {
  const username = await LeetMeshSession.signedInUsername(visit.tab.id);
  return username === visit.leetcodeUsername && await sameProblemTab(visit.tab, visit.problem);
}

function publishActivity(entry, visit, problem, checkedAt) {
  return LeetMeshSession.requestBackend(entry.backendUrl, "/api/activity/heartbeat", {
    heartbeatToken: entry.session.heartbeatToken,
    problemSlug: problem.slug,
    problemTitle: problem.title,
    problemTags: problem.tags,
  }, async () => {
    if (checkedAt === null || Date.now() - checkedAt > ACCOUNT_CHECK_MAX_AGE_MS) {
      if (!(await accountMatchesVisit(visit))) return false;
    } else if (!(await sameProblemTab(visit.tab, problem))) {
      return false;
    }
    const latest = await LeetMeshSession.currentCommunity(entry);
    const age = Date.now() - visit.lastVisitedAt;
    return Boolean(latest && !latest.session.revoked &&
      age >= 0 && age <= RECENT_PROBLEM_MAX_AGE_MS &&
      latest.session.leetcodeUsername === visit.leetcodeUsername &&
      latest.session.heartbeatToken === entry.session.heartbeatToken);
  });
}

async function sendToCommunity(entry, visit, problem, checkedAt) {
  const { session } = entry;
  if (!session.heartbeatToken || session.heartbeatExpiresAt <= Date.now() / 1000) {
    const renewed = await LeetMeshSession.renew(entry);
    if (renewed) await publishActivity(renewed, visit, problem, null);
    return;
  }

  const result = await publishActivity(entry, visit, problem, checkedAt);
  if (result?.status === 401) {
    const renewed = await LeetMeshSession.renew(entry);
    if (renewed) await publishActivity(renewed, visit, problem, null);
  }
}

async function heartbeatTick() {
  const recent = await pruneRecentProblemVisits();
  const entries = Object.values(await LeetMeshSession.getCommunities())
    .filter((entry) => entry.session && !entry.session.revoked && entry.sharingSince !== null);
  if (!entries.length) return;

  const visit = await getLastVisitedOpenProblem(recent);
  if (!visit) return;
  const destinations = entries.filter((entry) => (
    (!entry.session.leetcodeUsername || entry.session.leetcodeUsername === visit.leetcodeUsername) &&
    entry.backendUrl === entry.session.backendUrl &&
    entry.sharingSince < visit.lastVisitedAt
  ));
  if (!destinations.length) return;

  const problem = await getProblemDetails(visit.tab, visit.problem);
  if (!(await accountMatchesVisit(visit))) return;
  const checkedAt = Date.now();

  let next = 0;
  const workers = Math.min(MAX_CONCURRENT_HEARTBEATS, destinations.length);
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < destinations.length) {
      const entry = destinations[next++];
      // Local permissions and remote availability are independent per origin.
      await sendToCommunity(entry, visit, problem, checkedAt).catch(() => {});
    }
  }));
}

function sendHeartbeat() {
  activeHeartbeat ??= heartbeatTick().finally(() => { activeHeartbeat = undefined; });
  return activeHeartbeat;
}

const browserActions = {
  "leetmesh:get-state": () => LeetMeshSession.currentState(),
  "leetmesh:check-links": () => LeetMeshSession.checkLinks(),
  "leetmesh:add-server": (message) => LeetMeshSession.addServer(message),
  "leetmesh:claim": (message) => LeetMeshSession.claimLink(message),
  "leetmesh:set-sharing": (message) => LeetMeshSession.setSharing(message),
  "leetmesh:unlink": (message) => LeetMeshSession.unlink(message),
  "leetmesh:remove-server": (message) => LeetMeshSession.removeServer(message),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    sender.url !== chrome.runtime.getURL("popup.html") &&
    sender.url !== chrome.runtime.getURL("options.html")
  ) {
    return false;
  }

  if (!Object.hasOwn(browserActions, message?.type)) return false;
  Promise.resolve().then(() => browserActions[message.type](message)).then(
    (data) => sendResponse({ ok: true, ...data }),
    (error) => sendResponse({ ok: false, error: error.message || "LeetMesh could not complete the request." }),
  );
  return true;
});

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

chrome.tabs.onRemoved.addListener((tabId) => {
  updateRecentProblemVisits((recent) => {
    const next = recent.filter((entry) => entry?.tabId !== tabId);
    return next.length === recent.length ? recent : next;
  }).catch(() => {});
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
