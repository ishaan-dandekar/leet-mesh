import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const scriptNames = ["backend-config.js", "link-session.js", "background.js", "popup.js", "content.js"];
const scripts = Object.fromEntries(await Promise.all(scriptNames.map(async (name) => [
  name,
  await readFile(new URL("../extension/" + name, import.meta.url), "utf8"),
])));

const alpha = "https://alpha.example";
const beta = "https://beta.example";
const alphaLink = "alpha-link";
const betaLink = "beta-link";
const sharedUsername = "linked-user";
const renamedUsername = "second-user";
const alphaUnlink = "a".repeat(64);
const alphaHeartbeat = "b".repeat(64);
const betaUnlink = "c".repeat(64);
const betaHeartbeat = "d".repeat(64);
const rotatedUnlink = "e".repeat(64);
const rotatedHeartbeat = "f".repeat(64);
const membershipTime = Date.now();
const expiresLater = Math.floor(membershipTime / 1000) + 600;
const expired = Math.floor(membershipTime / 1000) - 1;
const popupUrl = "chrome-extension://leetmesh/popup.html";
const optionsUrl = "chrome-extension://leetmesh/options.html";

function json(body = { ok: true }, status = 200) {
  return Response.json(body, { status });
}

function credentials(origin, overrides = {}) {
  return {
    ok: true,
    leetcodeUsername: sharedUsername,
    unlinkToken: origin === alpha ? alphaUnlink : betaUnlink,
    heartbeatToken: origin === alpha ? alphaHeartbeat : betaHeartbeat,
    heartbeatExpiresAt: expiresLater,
    ...overrides,
  };
}

function entry(origin, {
  state = {},
  sharingSince = membershipTime - 10_000,
} = {}) {
  const { ok, ...session } = credentials(origin);
  return {
    name: origin === alpha ? "Alpha" : "Beta",
    backendUrl: origin,
    sharingSince,
    session: state === null ? null : {
      id: origin === alpha ? alphaLink : betaLink,
      backendUrl: origin,
      ...session,
      ...state,
    },
  };
}

function fixtureEvent() {
  return { addListener() {} };
}

function loadExtension({
  tabUrl = "https://leetcode.com/problems/two-sum/",
  entries = { [alpha]: entry(alpha), [beta]: entry(beta) },
  legacy = null,
  permitted = [alpha, beta],
  route = () => json(),
} = {}) {
  const tab = {
    id: 5, windowId: 10, url: tabUrl, title: "Two Sum", active: true,
  };
  const store = structuredClone(legacy ?? { communityLinks: { version: 1, entries } });
  const activePermissions = new Set(permitted);
  const calls = [];
  const removedPermissions = [];
  const storageAccessLevels = [];
  let time = membershipTime;
  let usernameLookups = 0;
  let userStatus = { ok: true, username: sharedUsername };
  let onMessage;
  let onStorageChange;

  class Clock extends Date {
    static now() { return time; }
  }

  store.recentProblemPages = [{
    tabId: tab.id, windowId: tab.windowId, slug: "two-sum", lastVisitedAt: time - 1_000,
    leetcodeUsername: sharedUsername,
  }];
  const scope = vm.createContext({
    AbortSignal,
    Date: Clock,
    URL,
    crypto: { randomUUID },
    fetch: async (url, options) => {
      const { origin, pathname } = new URL(url);
      const call = { origin, path: pathname, request: JSON.parse(options.body), redirect: options.redirect };
      calls.push(call);
      return route(call);
    },
    importScripts(...names) {
      for (const name of names) vm.runInContext(scripts[name], scope, { filename: name });
    },
    chrome: {
      alarms: { get: async () => ({}), onAlarm: fixtureEvent() },
      permissions: {
        contains: async ({ origins }) => origins.every((origin) => activePermissions.has(origin.slice(0, -2))),
        remove: async ({ origins }) => {
          for (const permission of origins) {
            removedPermissions.push(permission);
            activePermissions.delete(permission.slice(0, -2));
          }
          return true;
        },
        onRemoved: fixtureEvent(),
      },
      runtime: {
        getURL: (file) => "chrome-extension://leetmesh/" + file,
        onMessage: { addListener: (handler) => { onMessage = handler; } },
        onInstalled: fixtureEvent(),
        onStartup: fixtureEvent(),
      },
      storage: {
        local: {
          async setAccessLevel({ accessLevel }) {
            storageAccessLevels.push(accessLevel);
          },
          async get(names) {
            if (typeof names === "string") names = [names];
            return structuredClone(Object.fromEntries(names.map((name) => [name, store[name]])));
          },
          async set(values) {
            Object.assign(store, structuredClone(values));
            onStorageChange?.(values, "local");
          },
          async remove(names) {
            if (typeof names === "string") names = [names];
            for (const name of names) delete store[name];
          },
        },
      },
      tabs: {
        query: async () => [tab],
        get: async () => tab,
        sendMessage: async (_, message) => {
          if (message.type === "getLeetCodeUser") {
            usernameLookups++;
            if (userStatus instanceof Error) throw userStatus;
            return userStatus;
          }
          return {
            ok: true,
            problem: { title: "Two Sum", slug: "two-sum", tags: [{ name: "Array", slug: "array" }] },
          };
        },
        onActivated: fixtureEvent(),
        onUpdated: fixtureEvent(),
        onRemoved: fixtureEvent(),
      },
      windows: { get: async () => ({ focused: true }), onFocusChanged: fixtureEvent() },
    },
  });
  vm.runInContext(scripts["background.js"], scope, { filename: "background.js" });

  return {
    calls,
    store,
    removedPermissions,
    storageAccessLevels,
    entry(origin) { return store.communityLinks?.entries?.[origin]; },
    usernameLookups() { return usernameLookups; },
    setUserStatus(status) { userStatus = status; },
    setPermission(origin, granted) {
      if (granted) activePermissions.add(origin);
      else activePermissions.delete(origin);
    },
    advance(milliseconds = 1_000) { time += milliseconds; },
    async openPopup() {
      const elements = {};
      const document = {
        createElement: () => ({}),
        getElementById(id) {
          const element = {
            addEventListener(type, handler) { this[type] = handler; },
            classList: { toggle(name, value) { element[name] = value; } },
            replaceChildren() {},
            append() {},
          };
          return elements[id] = element;
        },
      };
      const chrome = {
        runtime: { sendMessage: ({ type, ...fields }) => this.message(type.slice("leetmesh:".length), fields) },
        storage: { onChanged: { addListener(handler) { onStorageChange = handler; } } },
        permissions: { onAdded: fixtureEvent(), onRemoved: fixtureEvent() },
        tabs: scope.chrome.tabs,
      };
      vm.runInNewContext(scripts["popup.js"], { chrome, document, URL });
      await new Promise((resolve) => setImmediate(resolve));
      return elements;
    },
    visit() { return vm.runInContext("chrome.tabs.get(5).then(rememberCurrentVisit)", scope); },
    heartbeat() { return vm.runInContext("sendHeartbeat()", scope); },
    message(type, fields = {}, sender = popupUrl) {
      return new Promise((resolve) => {
        assert.equal(onMessage({ type: "leetmesh:" + type, ...fields }, { url: sender }, resolve), true);
      });
    },
    ignoresMessage(type, fields, sender) {
      return !onMessage({ type: "leetmesh:" + type, ...fields }, { url: sender }, () => {});
    },
  };
}

function claim(extension, backendUrl, linkId = null, leetcodeUsername = sharedUsername) {
  return extension.message("claim", { backendUrl, linkId, tabId: 5, leetcodeUsername, code: "ABCDEFGH" });
}

function sharing(extension, backendUrl, linkId, enabled) {
  return extension.message("set-sharing", { backendUrl, linkId, enabled });
}

function heartbeatOrigins(extension) {
  return extension.calls.filter(({ path }) => path === "/api/activity/heartbeat").map(({ origin }) => origin);
}

test("the content script on another user's profile reads only the signed-in account", async () => {
  const manifest = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const script = manifest.content_scripts.find(({ js }) => js.includes("content.js"));
  assert.deepEqual(script.matches, ["https://leetcode.com/*"]);
  let listener;
  const requests = [];
  vm.runInNewContext(scripts["content.js"], {
    AbortSignal,
    window: { location: new URL("https://leetcode.com/u/someone-else/") },
    chrome: { runtime: { onMessage: { addListener(handler) { listener = handler; } } } },
    fetch: async (url, options) => {
      requests.push({ url, query: JSON.parse(options.body).query });
      return json({ data: { userStatus: { isSignedIn: true, username: sharedUsername } } });
    },
  });
  const send = (type) => new Promise((resolve) => listener({ type }, {}, resolve));
  assert.equal(requests.length, 0);
  assert.equal((await send("getLeetCodeUser")).username, sharedUsername);
  assert.equal((await send("getCurrentProblemDetails")).problem, null);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://leetcode.com/graphql");
  assert.match(requests[0].query, /userStatus/);
});

for (const path of ["/", "/u/someone-else/", "/problemset/?page=2", "/problems/two-sum/"]) {
  test(`popup can link from ${path} and rechecks the account before claiming`, async () => {
    const extension = loadExtension({
      tabUrl: "https://leetcode.com" + path,
      entries: { [alpha]: entry(alpha, { state: null, sharingSince: null }) },
      route: () => json(credentials(alpha)),
    });
    const popup = await extension.openPopup();
    popup.community.value = alpha;
    popup.community.change();
    assert.equal(popup.username.textContent, sharedUsername);
    assert.equal(popup.link.disabled, false);
    assert.equal(popup.shareActivity.checked, true);
    assert.equal(popup.link.textContent, "Link and share activity");
    assert.match(popup.linkHelp.textContent, /Discord panel/);
    popup.code.value = "ABCDEFGH";
    popup.linkView.submit({ preventDefault() {} });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(extension.usernameLookups(), 2);
    assert.equal(extension.calls[0].path, "/api/link/claim");
    assert.deepEqual(extension.calls[0].request, { code: "ABCDEFGH", leetcodeUsername: sharedUsername });
    assert.equal(extension.entry(alpha).session.leetcodeUsername, sharedUsername);
    assert.equal(extension.entry(alpha).sharingSince, membershipTime);
    assert.equal(popup.toggleSharing.textContent, "Pause sharing");
    assert.match(popup.status.textContent, /New problem visits will be shared/);
  });
}

test("non-problem pages never record visits or publish activity with sharing enabled", async () => {
  for (const path of ["/", "/u/someone-else/", "/problemset/", "/discuss/"]) {
    const extension = loadExtension({ tabUrl: "https://leetcode.com" + path });
    const previous = structuredClone(extension.store.recentProblemPages);
    await extension.visit();
    await extension.heartbeat();
    assert.deepEqual(extension.store.recentProblemPages, previous);
    assert.equal(extension.usernameLookups(), 0);
    assert.equal(extension.calls.length, 0);
  }
});

test("relinking from the homepage stops if the signed-in account changes before submission", async () => {
  const extension = loadExtension({
    tabUrl: "https://leetcode.com/",
    entries: { [alpha]: entry(alpha) },
    route: ({ path }) => path === "/api/link/claim"
      ? json(credentials(alpha, { leetcodeUsername: renamedUsername, unlinkToken: rotatedUnlink }))
      : json(),
  });
  const popup = await extension.openPopup();
  popup.community.value = alpha;
  popup.community.change();
  popup.code.focus = () => {};
  popup.relink.click();
  popup.code.value = "ABCDEFGH";
  extension.setUserStatus({ ok: true, username: renamedUsername });
  popup.linkView.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(extension.calls.map(({ path }) => path), ["/api/link/status"]);
  assert.equal(extension.entry(alpha).session.id, alphaLink);
  assert.equal(popup.username.textContent, renamedUsername);
  assert.match(popup.status.textContent, /account changed/);

  popup.linkView.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(extension.calls.at(-1).request.unlinkToken, alphaUnlink);
  assert.equal(extension.entry(alpha).session.leetcodeUsername, renamedUsername);
});

test("popup requires a signed-in account on the exact HTTPS LeetCode site", async () => {
  for (const tabUrl of ["https://leetcode.com.example/", "http://leetcode.com/", "https://leetcode.com/"]) {
    const extension = loadExtension({ tabUrl, entries: { [alpha]: entry(alpha, { state: null }) } });
    const onLeetCode = tabUrl === "https://leetcode.com/";
    if (onLeetCode) extension.setUserStatus({ ok: false, signedOut: true });
    const popup = await extension.openPopup();
    popup.community.value = alpha;
    popup.community.change();
    assert.equal(popup.link.disabled, true);
    assert.equal(extension.usernameLookups(), onLeetCode ? 1 : 0);
    assert.match(popup.username.textContent, onLeetCode ? /Sign in/ : /Open .*LeetCode page/);
  }
});

test("fans one freshly detected matching visit out to both enabled origins with separate credentials", async () => {
  const extension = loadExtension();
  await extension.heartbeat();

  assert.equal(extension.usernameLookups(), 1);
  assert.deepEqual(heartbeatOrigins(extension).sort(), [alpha, beta]);
  for (const call of extension.calls) {
    assert.equal(call.redirect, "error");
    assert.deepEqual(call.request, {
      heartbeatToken: call.origin === alpha ? alphaHeartbeat : betaHeartbeat,
      problemSlug: "two-sum",
      problemTitle: "Two Sum",
      problemTags: [{ name: "Array", slug: "array" }],
    });
  }
});

test("pauses safely on mismatch, sign-out, or failed detection and resumes when the username returns", async () => {
  const extension = loadExtension();
  for (const status of [
    { ok: true, username: "unlinked-user" },
    { ok: false, signedOut: true },
    new Error("Problem tab receiving end unavailable"),
  ]) {
    extension.setUserStatus(status);
    await extension.heartbeat();
  }
  assert.equal(extension.calls.length, 0);
  assert.equal(extension.entry(alpha).session.leetcodeUsername, sharedUsername);
  assert.equal(extension.entry(beta).session.leetcodeUsername, sharedUsername);

  extension.setUserStatus({ ok: true, username: sharedUsername });
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension).sort(), [alpha, beta]);
});

test("never sends a stale visit under a newly detected account", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha), [beta]: entry(beta, { state: { leetcodeUsername: renamedUsername } }) },
  });
  extension.setUserStatus({ ok: true, username: renamedUsername });
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), []);

  delete extension.store.recentProblemPages[0].leetcodeUsername;
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), []);

  extension.advance();
  await extension.visit();
  assert.equal(extension.store.recentProblemPages[0].leetcodeUsername, renamedUsername);
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [beta]);

  extension.setUserStatus({ ok: true, username: sharedUsername });
  extension.advance();
  await extension.visit();
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [beta, alpha]);
});

test("new links share by default starting with the next visit and can be paused", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha), [beta]: entry(beta, { state: null, sharingSince: null }) },
    route: (call) => call.path === "/api/link/claim" ? json(credentials(beta)) : json(),
  });
  assert.equal((await claim(extension, beta)).ok, true);
  const request = extension.calls[0];
  assert.equal(request.origin, beta);
  assert.equal(request.redirect, "error");
  assert.deepEqual(request.request, { code: "ABCDEFGH", leetcodeUsername: sharedUsername });

  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [alpha]);
  assert.equal(extension.entry(beta).sharingSince, membershipTime);

  const betaLinkId = extension.entry(beta).session.id;
  extension.advance();
  await extension.visit();
  extension.calls.length = 0;
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension).sort(), [alpha, beta]);

  assert.equal((await sharing(extension, beta, betaLinkId, false)).ok, true);
  extension.calls.length = 0;
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [alpha]);
});

test("opting out while linking keeps sharing paused until explicitly enabled", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha, { state: null, sharingSince: null }) },
    route: () => json(credentials(alpha)),
  });
  const popup = await extension.openPopup();
  popup.community.value = alpha;
  popup.community.change();
  popup.shareActivity.checked = false;
  popup.shareActivity.change();
  assert.equal(popup.link.textContent, "Link without sharing");
  popup.code.value = "ABCDEFGH";
  popup.linkView.submit({ preventDefault() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(extension.entry(alpha).sharingSince, null);
  assert.equal(popup.toggleSharing.textContent, "Enable sharing");
  assert.match(popup.status.textContent, /Sharing is paused/);
  extension.advance();
  await extension.visit();
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), []);
  await sharing(extension, alpha, extension.entry(alpha).session.id, true);
  extension.advance();
  await extension.visit();
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [alpha]);
});

test("relinking a paused community preserves the pause and leaves other communities alone", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha, { sharingSince: null }), [beta]: entry(beta) },
    route: () => json(credentials(alpha, { unlinkToken: rotatedUnlink, heartbeatToken: rotatedHeartbeat })),
  });
  const originalBeta = structuredClone(extension.entry(beta));
  assert.equal((await claim(extension, alpha, alphaLink)).ok, true);
  assert.equal(extension.entry(alpha).session.unlinkToken, rotatedUnlink);
  assert.equal(extension.entry(alpha).sharingSince, null);
  assert.deepEqual(extension.entry(beta), originalBeta);
  extension.advance();
  await extension.visit();
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [beta]);
});

test("does not try another backend when a selected backend rejects a link code", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha, { state: null }), [beta]: entry(beta, { state: null }) },
    route: () => json({ ok: false, error: "Invalid code." }, 404),
  });
  assert.equal((await claim(extension, alpha)).ok, false);
  assert.deepEqual(extension.calls.map(({ origin }) => origin), [alpha]);
  assert.equal(extension.calls[0].redirect, "error");
  assert.equal(extension.entry(alpha).session, null);
  assert.equal(extension.entry(beta).session, null);
});

test("renews only the expired credential", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha, { state: { heartbeatExpiresAt: expired } }), [beta]: entry(beta) },
    route: (call) => call.path === "/api/link/renew"
      ? json(credentials(alpha, { heartbeatToken: rotatedHeartbeat }))
      : json(),
  });

  await extension.heartbeat();
  const renewals = extension.calls.filter(({ path }) => path === "/api/link/renew");
  assert.deepEqual(renewals.map(({ origin, request }) => [origin, request]), [[alpha, { unlinkToken: alphaUnlink }]]);
  assert.deepEqual(heartbeatOrigins(extension).sort(), [alpha, beta]);
  assert.equal(extension.calls.find(({ origin, path }) => origin === alpha && path === "/api/activity/heartbeat").request.heartbeatToken, rotatedHeartbeat);
  assert.equal(extension.entry(alpha).session.heartbeatToken, rotatedHeartbeat);
  assert.equal(extension.entry(beta).session.heartbeatToken, betaHeartbeat);
});

test("rechecks the LeetCode account before retrying a rejected heartbeat", async () => {
  const renewalStarted = Promise.withResolvers();
  const renewalResponse = Promise.withResolvers();
  const extension = loadExtension({
    route: ({ origin, path, request }) => {
      if (origin === beta) return json();
      if (path === "/api/link/renew") {
        renewalStarted.resolve();
        return renewalResponse.promise;
      }
      return request.heartbeatToken === alphaHeartbeat ? json({ ok: false }, 401) : json();
    },
  });
  const tick = extension.heartbeat();
  await renewalStarted.promise;
  extension.setUserStatus({ ok: true, username: renamedUsername });
  renewalResponse.resolve(json(credentials(alpha, { heartbeatToken: rotatedHeartbeat })));
  await tick;

  const alphaPaths = extension.calls.filter(({ origin }) => origin === alpha).map(({ path }) => path);
  assert.deepEqual(alphaPaths, ["/api/activity/heartbeat", "/api/link/renew"]);
  assert.equal(extension.entry(alpha).session.heartbeatToken, rotatedHeartbeat);
  assert.equal(extension.entry(beta).session.heartbeatToken, betaHeartbeat);
});

test("opening the popup checks a paused link and replaces the linked account with reconnection help", async () => {
  const response = Promise.withResolvers();
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha, { sharingSince: null }) },
    route: () => response.promise,
  });
  const popup = await extension.openPopup();
  popup.community.value = alpha;
  popup.community.change();
  assert.equal(extension.calls[0].path, "/api/link/status");
  response.resolve(json({ ok: false, code: "INVALID_LINK" }, 401));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(popup.linkedView.hidden, true);
  assert.equal(popup.linkView.hidden, false);
  assert.match(popup.linkHelp.textContent, /no longer valid/);
  assert.equal(extension.calls.length, 1);
});

for (const paused of [true, false]) {
  test(`remote unlink clears the saved link on UI check with sharing ${paused ? "paused" : "enabled"}`, async () => {
    const extension = loadExtension({
      entries: { [alpha]: entry(alpha, paused ? { sharingSince: null } : {}), [beta]: entry(beta) },
      route: ({ origin, path }) => {
        if (path === "/api/link/claim") return json(credentials(alpha, { unlinkToken: rotatedUnlink }));
        return origin === alpha ? json({ ok: false, code: "INVALID_LINK" }, 401) : json();
      },
    });
    const originalBeta = structuredClone(extension.entry(beta));
    extension.store.recentProblemPages = [];
    assert.equal((await extension.message("check-links")).ok, true);
    assert.deepEqual(extension.calls.map(({ origin, path, request }) => [origin, path, request]), [
      [alpha, "/api/link/status", { unlinkToken: alphaUnlink }],
      [beta, "/api/link/status", { unlinkToken: betaUnlink }],
    ]);
    assert.equal(extension.entry(alpha).session, null);
    assert.equal(extension.entry(alpha).sharingSince, null);
    assert.deepEqual(extension.entry(beta), originalBeta);
    const state = await extension.message("get-state");
    const community = state.communities.find(({ backendUrl }) => backendUrl === alpha);
    assert.equal(community.revoked, true);
    assert.equal(community.sharingEnabled, false);
    assert.equal(community.linkId, null);
    assert.equal(community.leetcodeUsername, null);
    assert.equal((await claim(extension, alpha)).ok, true);
    assert.equal("unlinkToken" in extension.calls.at(-1).request, false);
    assert.equal(extension.entry(alpha).sharingSince, membershipTime);
    assert.equal((await extension.message("get-state")).communities[0].revoked, false);
  });
}

test("link checks preserve credentials during outages, unknown responses and permission loss", async () => {
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha, { sharingSince: null }), [beta]: entry(beta) },
    route: ({ origin }) => {
      if (origin === alpha) throw new Error("offline");
      return json({ ok: false }, 503);
    },
  });
  const original = structuredClone(extension.store.communityLinks);
  await extension.message("check-links");
  assert.equal(extension.calls.length, 2);
  assert.deepEqual(extension.store.communityLinks, original);
  extension.setPermission(alpha, false);
  await extension.message("check-links");
  assert.deepEqual(extension.calls.map(({ origin }) => origin), [alpha, beta, beta]);
  assert.deepEqual(extension.store.communityLinks, original);

  for (const status of [401, 404]) {
    const older = loadExtension({ route: () => json({ ok: false }, status) });
    const before = structuredClone(older.store.communityLinks);
    await older.message("check-links");
    assert.deepEqual(older.store.communityLinks, before);
  }
});

test("a delayed status rejection cannot invalidate a replacement link", async () => {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const extension = loadExtension({
    entries: { [alpha]: entry(alpha) },
    route: ({ path }) => {
      if (path === "/api/link/status") {
        started.resolve();
        return response.promise;
      }
      return json(credentials(alpha, { unlinkToken: rotatedUnlink, heartbeatToken: rotatedHeartbeat }));
    },
  });
  const pending = extension.message("check-links");
  await started.promise;
  assert.equal((await claim(extension, alpha, alphaLink)).ok, true);
  const replacement = structuredClone(extension.entry(alpha));
  response.resolve(json({ ok: false, code: "INVALID_LINK" }, 401));
  await pending;
  assert.deepEqual(extension.entry(alpha), replacement);
});

test("heartbeat renewal distinguishes an invalidated link from a temporary outage", async () => {
  const extension = loadExtension({
    route: ({ origin, path }) => path === "/api/link/renew" && origin === beta
      ? json({ ok: false }, 503)
      : json({ ok: false, code: "INVALID_LINK" }, 401),
  });
  const originalBeta = structuredClone(extension.entry(beta));
  await extension.heartbeat();
  assert.equal(extension.entry(alpha).session, null);
  assert.equal(extension.entry(alpha).sharingSince, null);
  assert.deepEqual(extension.entry(beta), originalBeta);
});

test("renewal denial revokes only the affected link and leaves it available to unlink", async () => {
  const extension = loadExtension({
    route: ({ origin, path }) => origin === alpha && path !== "/api/link/unlink"
      ? json({ ok: false }, 401)
      : json(),
  });

  await extension.heartbeat();
  await extension.heartbeat();
  assert.deepEqual(extension.calls.filter(({ origin }) => origin === alpha).map(({ path }) => path), [
    "/api/activity/heartbeat", "/api/link/renew",
  ]);
  assert.equal(heartbeatOrigins(extension).filter((origin) => origin === beta).length, 2);
  assert.equal(extension.entry(alpha).session.revoked, true);
  assert.equal(extension.entry(alpha).session.unlinkToken, alphaUnlink);
  assert.equal(extension.entry(beta).session.heartbeatToken, betaHeartbeat);

  const result = await extension.message("unlink", { backendUrl: alpha, linkId: alphaLink });
  assert.equal(result.ok, true);
  assert.deepEqual(extension.calls.at(-1).request, { unlinkToken: alphaUnlink });
  assert.equal(extension.entry(alpha).session, null);
  assert.equal(extension.entry(beta).session.id, betaLink);
  assert.equal(extension.store.recentProblemPages.length, 1);
});

test("a stalled or timed-out backend does not block a second backend's heartbeat", async () => {
  const alphaStarted = Promise.withResolvers();
  const alphaResponse = Promise.withResolvers();
  const betaReached = Promise.withResolvers();
  const extension = loadExtension({
    route: (call) => {
      if (call.origin === alpha) {
        alphaStarted.resolve();
        return alphaResponse.promise;
      }
      betaReached.resolve();
      return json();
    },
  });

  const tick = extension.heartbeat();
  await alphaStarted.promise;
  try {
    await Promise.race([
      betaReached.promise,
      new Promise((resolve, reject) => setImmediate(() => reject(new Error("Beta heartbeat waited on Alpha")))),
    ]);
  } finally {
    alphaResponse.reject(new DOMException("The request timed out.", "TimeoutError"));
    await tick;
  }
  assert.equal(extension.entry(alpha).session.id, alphaLink);
  assert.equal(extension.entry(beta).session.id, betaLink);
});

test("legacy flat links renew against their pinned origin and preserve the selected unlinked server", async () => {
  const extension = loadExtension({
    legacy: { backendUrl: beta, linkedBackendUrl: alpha, linkToken: alphaUnlink, leetcodeUsername: sharedUsername },
    route: (call) => call.path === "/api/link/renew" ? json(credentials(alpha)) : json(),
  });
  await extension.heartbeat();

  assert.deepEqual(extension.calls.map(({ origin, path }) => [origin, path]), [
    [alpha, "/api/link/renew"], [alpha, "/api/activity/heartbeat"],
  ]);
  assert.deepEqual(extension.calls[0].request, { unlinkToken: alphaUnlink });
  assert.equal(extension.entry(alpha).session.unlinkToken, alphaUnlink);
  assert.equal(extension.entry(alpha).session.heartbeatToken, alphaHeartbeat);
  assert.equal(extension.entry(beta).session, null);
  assert.equal(extension.store.linkToken, undefined);
});

test("single-session migration preserves credentials, separate origin, and active sharing", async () => {
  const session = entry(alpha).session;
  const extension = loadExtension({
    legacy: { backendUrl: beta, linkedSession: session },
  });

  const state = await extension.message("get-state");
  assert.equal(state.ok, true);
  assert.equal(state.communities.find(({ backendUrl }) => backendUrl === alpha).sharingEnabled, true);
  assert.equal(state.communities.find(({ backendUrl }) => backendUrl === beta).sharingEnabled, false);
  assert.deepEqual(extension.entry(alpha).session, session);
  assert.equal(extension.entry(beta).session, null);
  assert.equal(extension.store.linkedSession, undefined);
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [alpha]);
});

test("retains credentials and stops sending to an origin whose permission was revoked", async () => {
  const extension = loadExtension();
  extension.setPermission(alpha, false);

  const state = await extension.message("get-state");
  assert.equal(state.communities.find(({ backendUrl }) => backendUrl === alpha).hasAccess, false);
  assert.equal(state.communities.find(({ backendUrl }) => backendUrl === beta).hasAccess, true);
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [beta]);
  assert.equal(extension.entry(alpha).session.unlinkToken, alphaUnlink);

  const unlink = await extension.message("unlink", { backendUrl: alpha, linkId: alphaLink });
  assert.equal(unlink.ok, false);
  assert.equal(extension.entry(alpha).session.unlinkToken, alphaUnlink);
  assert.equal(extension.calls.length, 1);
});

test("validates permissions when adding a server and strips credentials from extension page responses", async () => {
  const gamma = "https://gamma.example";
  const extension = loadExtension();
  const addFields = { backendUrl: "  HTTPS://GAMMA.EXAMPLE/  ", name: "New Server" };
  let add = await extension.message("add-server", addFields, optionsUrl);
  assert.equal(add.ok, false);
  assert.equal(extension.entry(gamma), undefined);

  extension.setPermission(gamma, true);
  add = await extension.message("add-server", addFields, optionsUrl);
  assert.equal(add.ok, true);
  assert.equal(extension.entry(gamma).name, "New Server");
  assert.equal(extension.entry(gamma).session, null);
  assert.equal(extension.calls.length, 0);

  const state = await extension.message("get-state");
  assert.equal(state.ok, true);
  const community = state.communities.find(({ backendUrl }) => backendUrl === alpha);
  assert.equal(community.linkId, alphaLink);
  assert.equal(community.leetcodeUsername, sharedUsername);
  assert.deepEqual(Object.keys(community).sort(), [
    "backendUrl", "hasAccess", "leetcodeUsername", "linkId", "name", "revoked", "sharingEnabled",
  ]);
  const stateText = JSON.stringify(state);
  for (const secret of [alphaHeartbeat, alphaUnlink, betaHeartbeat, betaUnlink]) {
    assert.equal(stateText.includes(secret), false);
  }
  assert.deepEqual(extension.storageAccessLevels, ["TRUSTED_CONTEXTS"]);
  assert.equal(extension.ignoresMessage(
    "unlink", { backendUrl: beta, linkId: betaLink }, "https://leetcode.com/problems/two-sum/",
  ), true);
  assert.equal(extension.calls.length, 0);
});

test("only an unlinked server can be removed without affecting other permissions", async () => {
  const extension = loadExtension();
  const originalBeta = structuredClone(extension.entry(beta));
  const removal = () => extension.message("remove-server", { backendUrl: alpha }, optionsUrl);
  assert.equal((await removal()).ok, false);
  assert.equal(extension.entry(alpha).session.id, alphaLink);
  assert.equal(extension.calls.length, 0);

  const result = await extension.message("unlink", { backendUrl: alpha, linkId: alphaLink });
  assert.equal(result.ok, true);
  assert.equal((await removal()).ok, true);
  assert.equal(extension.entry(alpha), undefined);
  assert.deepEqual(extension.entry(beta), originalBeta);
  assert.deepEqual(extension.removedPermissions, [alpha + "/*"]);
});

test("a relink conflict preserves both original links and the original sharing preference", async () => {
  const extension = loadExtension({
    route: () => json({ ok: false, error: "Username is already linked." }, 409),
  });
  extension.setUserStatus({ ok: true, username: renamedUsername });
  const original = structuredClone(extension.store.communityLinks);
  const result = await claim(extension, alpha, alphaLink, renamedUsername);
  assert.equal(result.ok, false);
  assert.equal(result.error, "Username is already linked.");
  assert.deepEqual(extension.calls[0].request, {
    code: "ABCDEFGH", leetcodeUsername: renamedUsername, unlinkToken: alphaUnlink,
  });
  assert.deepEqual(extension.store.communityLinks, original);
});

test("ignores an old heartbeat rejection after relink and requires a new visit to resume", async () => {
  const oldHeartbeatStarted = Promise.withResolvers();
  const oldHeartbeat = Promise.withResolvers();
  const extension = loadExtension({
    route: ({ origin, path, request }) => {
      if (origin === beta) return json();
      if (path === "/api/activity/heartbeat" && request.heartbeatToken === alphaHeartbeat) {
        oldHeartbeatStarted.resolve();
        return oldHeartbeat.promise;
      }
      if (path === "/api/link/claim") {
        return json(credentials(alpha, { unlinkToken: rotatedUnlink, heartbeatToken: rotatedHeartbeat }));
      }
      return json();
    },
  });

  const pending = extension.heartbeat();
  await oldHeartbeatStarted.promise;
  extension.advance();
  assert.equal((await claim(extension, alpha, alphaLink)).ok, true);

  oldHeartbeat.resolve(json({ ok: false }, 401));
  await pending;
  assert.notEqual(extension.entry(alpha).session.id, alphaLink);
  assert.equal(extension.entry(alpha).session.unlinkToken, rotatedUnlink);
  assert.equal(extension.entry(alpha).session.heartbeatToken, rotatedHeartbeat);
  assert.notEqual(extension.entry(alpha).session.revoked, true);
  assert.equal(extension.calls.filter(({ path }) => path === "/api/link/renew").length, 0);
  assert.equal(extension.entry(beta).session.id, betaLink);

  extension.calls.length = 0;
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension), [beta]);
  extension.advance();
  await extension.visit();
  extension.calls.length = 0;
  await extension.heartbeat();
  assert.deepEqual(heartbeatOrigins(extension).sort(), [alpha, beta]);
});

test("concurrent claims for different backends preserve both links and never reuse credentials", async () => {
  const extension = loadExtension({
    entries: {
      [alpha]: entry(alpha, { state: null, sharingSince: null }),
      [beta]: entry(beta, { state: null, sharingSince: null }),
    },
    route: ({ origin }) => json(credentials(origin)),
  });
  const [first, second] = await Promise.all([claim(extension, alpha), claim(extension, beta)]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.deepEqual(extension.calls.map(({ origin }) => origin).sort(), [alpha, beta]);
  assert.ok(extension.calls.every(({ request }) => !("unlinkToken" in request)));
  assert.equal(extension.entry(alpha).session.unlinkToken, alphaUnlink);
  assert.equal(extension.entry(beta).session.unlinkToken, betaUnlink);
  assert.equal(extension.entry(alpha).sharingSince, membershipTime);
  assert.equal(extension.entry(beta).sharingSince, membershipTime);
});
