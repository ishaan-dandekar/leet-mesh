(() => {
  const COMMUNITIES_KEY = "communityLinks";
  const STORAGE_VERSION = 1;
  const LEGACY_BACKEND_URL = "https://leetmesh.ishaan-dandekar.workers.dev";
  const LEGACY_STORAGE_KEYS = ["backendUrl", "linkedSession", "linkToken", "leetcodeUsername", "linkedBackendUrl", "linkedAt"];

  function normalizeBackendUrl(value) {
    let url;

    try {
      url = new URL(String(value || "").trim());
    } catch {
      throw new Error("Enter a valid HTTPS Worker URL.");
    }

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error("Use the HTTPS origin only, such as https://name.workers.dev.");
    }

    return url.origin;
  }

  function readOrigin(value) {
    try {
      return normalizeBackendUrl(value);
    } catch {
      return null;
    }
  }

  function legacyCommunities(stored) {
    const entries = {};
    const configured = readOrigin(stored.backendUrl);
    if (configured) {
      entries[configured] = { backendUrl: configured, name: "", session: null, sharingSince: null };
    }

    let session = stored.linkedSession;
    if (!session && stored.linkToken) {
      session = {
        id: "legacy",
        backendUrl: stored.linkedBackendUrl || stored.backendUrl || LEGACY_BACKEND_URL,
        leetcodeUsername: stored.leetcodeUsername || null,
        unlinkToken: stored.linkToken,
      };
    }

    if (session) {
      const origin = readOrigin(session.backendUrl);
      if (!origin) throw new Error("The existing link has an invalid server address.");
      entries[origin] = {
        backendUrl: origin,
        name: "",
        session: { ...session, backendUrl: origin },
        sharingSince: 0,
      };
    }
    return entries;
  }

  async function getCommunities() {
    const stored = await chrome.storage.local.get([COMMUNITIES_KEY, ...LEGACY_STORAGE_KEYS]);
    if (!Object.hasOwn(stored, COMMUNITIES_KEY) || stored[COMMUNITIES_KEY] === undefined) {
      return legacyCommunities(stored);
    }

    const { version, entries } = stored[COMMUNITIES_KEY] || {};
    if (version !== STORAGE_VERSION || !entries || typeof entries !== "object" || Array.isArray(entries)) {
      throw new Error("The saved LeetMesh server list uses an unsupported format.");
    }
    return entries;
  }

  function storeCommunities(entries) {
    return chrome.storage.local.set({ [COMMUNITIES_KEY]: { version: STORAGE_VERSION, entries } });
  }

  function originPermission(url) {
    return `${normalizeBackendUrl(url)}/*`;
  }

  globalThis.LeetMeshConfig = {
    COMMUNITIES_KEY,
    LEGACY_STORAGE_KEYS,
    getCommunities,
    normalizeBackendUrl,
    originPermission,
    storeCommunities,
  };
})();
