(() => {
  const USERNAME_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
  const activeChanges = new Map();
  let pendingWrite = Promise.resolve();
  let storageReady;

  function initializeStorage() {
    storageReady ??= (async () => {
      await chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
      const key = LeetMeshConfig.COMMUNITIES_KEY;
      const stored = await chrome.storage.local.get(key);
      const entries = await LeetMeshConfig.getCommunities();
      if (stored[key] === undefined) {
        await LeetMeshConfig.storeCommunities(entries);
      }
      await chrome.storage.local.remove(LeetMeshConfig.LEGACY_STORAGE_KEYS);
    })().catch((error) => {
      storageReady = undefined;
      throw error;
    });
    return storageReady;
  }

  async function getCommunities() {
    await initializeStorage();
    return LeetMeshConfig.getCommunities();
  }

  // Serialize storage commits for the shared map and network mutations for
  // each individual origin. A slow Worker never holds the map's write queue.
  function updateCommunities(update) {
    const write = pendingWrite.then(async () => {
      const entries = await getCommunities();
      const result = await update(entries);
      await LeetMeshConfig.storeCommunities(entries);
      return result;
    });
    pendingWrite = write.catch(() => {});
    return write;
  }

  function changeCommunity(backendUrl, change) {
    const previous = activeChanges.get(backendUrl) || Promise.resolve();
    const operation = previous.then(change);
    const settled = operation.catch(() => {}).finally(() => {
      if (activeChanges.get(backendUrl) === settled) activeChanges.delete(backendUrl);
    });
    activeChanges.set(backendUrl, settled);
    return operation;
  }

  async function hasBackendAccess(backendUrl) {
    return chrome.permissions.contains({
      origins: [LeetMeshConfig.originPermission(backendUrl)],
    });
  }

  async function requestBackend(backendUrl, path, body, isCurrent) {
    if (!(await hasBackendAccess(backendUrl))) {
      throw new Error("Open server settings and restore Chrome access for this server.");
    }
    if (isCurrent && !(await isCurrent())) return null;

    const response = await fetch(backendUrl + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(8000),
    });
    const data = await response.json().catch(() => null);
    return { status: response.status, ok: response.ok && data?.ok === true, data };
  }

  function credentials(backendUrl, data, id) {
    if (
      typeof data?.leetcodeUsername !== "string" || !USERNAME_PATTERN.test(data.leetcodeUsername) ||
      typeof data.heartbeatToken !== "string" || !/^[0-9a-f]{64}$/.test(data.heartbeatToken) ||
      typeof data.unlinkToken !== "string" || !/^[0-9a-f]{64}$/.test(data.unlinkToken) ||
      !Number.isSafeInteger(data?.heartbeatExpiresAt) ||
      data.heartbeatExpiresAt <= 0
    ) {
      throw new Error("The community backend returned invalid link credentials.");
    }

    return {
      id,
      backendUrl,
      leetcodeUsername: data.leetcodeUsername,
      unlinkToken: data.unlinkToken,
      heartbeatToken: data.heartbeatToken,
      heartbeatExpiresAt: data.heartbeatExpiresAt,
    };
  }

  async function currentState() {
    const entries = await getCommunities();
    return {
      communities: await Promise.all(Object.values(entries).map(async (entry) => ({
        backendUrl: entry.backendUrl,
        name: entry.name,
        linkId: entry.session?.id ?? null,
        leetcodeUsername: entry.session?.revoked ? null : entry.session?.leetcodeUsername ?? null,
        sharingEnabled: Boolean(entry.session) && !entry.session.revoked && entry.sharingSince !== null,
        revoked: Boolean(entry.invalidated || entry.session?.revoked),
        hasAccess: await hasBackendAccess(entry.backendUrl),
      }))),
    };
  }

  function requireCurrentBrowser(entries, backendUrl, linkId) {
    const entry = entries[backendUrl];
    if (!entry || entry.backendUrl !== backendUrl || (entry.session?.id ?? null) !== linkId ||
      (entry.session && entry.session.backendUrl !== backendUrl)) {
      throw new Error("This server link changed. Reopen the popup and try again.");
    }
    return entry;
  }

  function addServer(message) {
    const backendUrl = LeetMeshConfig.normalizeBackendUrl(message.backendUrl);
    return changeCommunity(backendUrl, () => updateCommunities(async (entries) => {
      if (!(await hasBackendAccess(backendUrl))) {
        throw new Error("Chrome did not grant access to this server.");
      }
      const entry = entries[backendUrl] || { backendUrl, name: "", session: null, sharingSince: null };
      if (typeof message.name === "string") {
        entry.name = message.name.replace(/[\p{C}]/gu, "").trim().slice(0, 60);
      }
      entries[backendUrl] = entry;
    }));
  }

  function claimLink(message) {
    const backendUrl = LeetMeshConfig.normalizeBackendUrl(message.backendUrl);
    return changeCommunity(backendUrl, async () => {
      const entry = requireCurrentBrowser(await getCommunities(), backendUrl, message.linkId);
      if (typeof message.code !== "string" || !/^[A-Z0-9]{8}$/.test(message.code)) {
        throw new Error("Enter the code from this server’s Discord linking panel.");
      }
      const leetcodeUsername = await signedInUsername(message.tabId);
      if (!leetcodeUsername || leetcodeUsername !== message.leetcodeUsername) {
        throw new Error("Your signed-in LeetCode account changed or could not be detected. Check your sign-in on LeetCode and try again.");
      }

      const result = await requestBackend(backendUrl, "/api/link/claim", {
        code: message.code,
        leetcodeUsername,
        ...(entry.session && { unlinkToken: entry.session.unlinkToken }),
      });
      if (!result.ok) {
        throw new Error(result.data?.error || "Could not link your LeetCode account.");
      }
      if (result.data.leetcodeUsername !== leetcodeUsername) {
        throw new Error("The backend returned a different LeetCode username.");
      }
      const session = credentials(backendUrl, result.data, crypto.randomUUID());

      return updateCommunities((entries) => {
        const current = requireCurrentBrowser(entries, backendUrl, message.linkId);
        // A relink keeps this community's preference. Start a new visit window
        // only after the claim succeeds so earlier visits stay private.
        const sharingEnabled = current.session
          ? !current.session.revoked && current.sharingSince !== null
          : message.shareActivity !== false;
        entries[backendUrl] = {
          ...current,
          session,
          invalidated: false,
          sharingSince: sharingEnabled ? Date.now() : null,
        };
        return { leetcodeUsername: session.leetcodeUsername, sharingEnabled };
      });
    });
  }

  function setSharing(message) {
    const backendUrl = LeetMeshConfig.normalizeBackendUrl(message.backendUrl);
    return changeCommunity(backendUrl, () => updateCommunities((entries) => {
      const entry = requireCurrentBrowser(entries, backendUrl, message.linkId);
      if (!entry.session || typeof message.enabled !== "boolean" || (message.enabled && entry.session.revoked)) {
        throw new Error("Link this server before enabling activity sharing.");
      }
      entry.sharingSince = message.enabled ? (entry.sharingSince ?? Date.now()) : null;
    }));
  }

  function unlink(message) {
    const backendUrl = LeetMeshConfig.normalizeBackendUrl(message.backendUrl);
    return changeCommunity(backendUrl, async () => {
      const session = await updateCommunities((entries) => {
        const entry = requireCurrentBrowser(entries, backendUrl, message.linkId);
        if (!entry.session) throw new Error("This server does not have a link.");
        // Closing sharing immediately also protects the user if the Worker is
        // unavailable and the unlink has to be retried.
        entry.sharingSince = null;
        return entry.session;
      });

      const result = await requestBackend(backendUrl, "/api/link/unlink", {
        unlinkToken: session.unlinkToken,
      });
      if (!result.ok && result.status !== 401) {
        throw new Error(result.data?.error || "Could not unlink from this server.");
      }

      await updateCommunities((entries) => {
        const entry = requireCurrentBrowser(entries, backendUrl, message.linkId);
        entry.session = null;
      });
      return { disconnected: !result.ok };
    });
  }

  function removeServer(message) {
    const backendUrl = LeetMeshConfig.normalizeBackendUrl(message.backendUrl);
    return changeCommunity(backendUrl, () => updateCommunities(async (entries) => {
      requireCurrentBrowser(entries, backendUrl, null);
      delete entries[backendUrl];
      // Chrome host permissions can cover different ports of the same host.
      const hostname = new URL(backendUrl).hostname;
      if (!Object.keys(entries).some((origin) => new URL(origin).hostname === hostname)) {
        try {
          await chrome.permissions.remove({ origins: [LeetMeshConfig.originPermission(backendUrl)] });
        } catch {
          // Saved links never use a removed origin, even if Chrome retains access.
        }
      }
    }));
  }

  function matchingEntry(entries, entry) {
    const current = entries[entry.backendUrl];
    if (
      current?.backendUrl !== entry.backendUrl ||
      current.session?.backendUrl !== entry.backendUrl ||
      current.session.id !== entry.session.id ||
      current.session.unlinkToken !== entry.session.unlinkToken ||
      current.sharingSince !== entry.sharingSince
    ) {
      return null;
    }
    return current;
  }

  async function currentCommunity(entry) {
    return matchingEntry(await getCommunities(), entry);
  }

  function invalidateLink(entry) {
    entry.session = null;
    entry.sharingSince = null;
    entry.invalidated = true;
  }

  // Check on opening the UI, even when paused or without a recent visit.
  // Keep this read outside the mutation queue so it can't delay a relink.
  async function checkLinks() {
    const entries = Object.values(await getCommunities());
    await Promise.allSettled(entries.map(async (entry) => {
      const { backendUrl, session } = entry;
      if (!session || session.backendUrl !== backendUrl) return;
      const result = await requestBackend(backendUrl, "/api/link/status", {
        unlinkToken: session.unlinkToken,
      });
      if (result.status !== 401 || result.data?.code !== "INVALID_LINK") return;
      await changeCommunity(backendUrl, () => updateCommunities((entries) => {
        const latest = matchingEntry(entries, entry);
        if (latest && latest.session.heartbeatToken === session.heartbeatToken) invalidateLink(latest);
      }));
    }));
  }

  function renew(entry) {
    const { backendUrl } = entry;
    return changeCommunity(backendUrl, async () => {
      const current = await currentCommunity(entry);
      if (!current || current.session.revoked || current.sharingSince === null) return null;
      if (current.session.heartbeatToken !== entry.session.heartbeatToken) return current;

      const result = await requestBackend(backendUrl, "/api/link/renew", {
        unlinkToken: current.session.unlinkToken,
      });
      if (result.status !== 401 && !result.ok) return null;
      return updateCommunities((entries) => {
        const latest = matchingEntry(entries, current);
        if (!latest || latest.session.heartbeatToken !== current.session.heartbeatToken) return null;
        if (result.status === 401) {
          if (result.data?.code === "INVALID_LINK") {
            invalidateLink(latest);
          } else {
            // Membership denial still allows explicit unlink with the saved credential.
            latest.sharingSince = null;
            latest.session = { ...latest.session, heartbeatToken: null, heartbeatExpiresAt: null, revoked: true };
          }
          return null;
        }
        if (result.data.unlinkToken !== current.session.unlinkToken ||
          (current.session.leetcodeUsername && result.data.leetcodeUsername !== current.session.leetcodeUsername)) {
          throw new Error("The community backend returned credentials for a different link.");
        }
        latest.session = credentials(backendUrl, result.data, latest.session.id);
        return latest;
      });
    });
  }

  async function signedInUsername(tabId) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: "getLeetCodeUser" });
      return result?.ok && typeof result.username === "string" && USERNAME_PATTERN.test(result.username)
        ? result.username
        : null;
    } catch {
      return null;
    }
  }

  globalThis.LeetMeshSession = {
    addServer,
    checkLinks,
    claimLink,
    currentCommunity,
    currentState,
    getCommunities,
    hasBackendAccess,
    removeServer,
    renew,
    requestBackend,
    setSharing,
    signedInUsername,
    unlink,
  };
  initializeStorage().catch(() => {});
})();
