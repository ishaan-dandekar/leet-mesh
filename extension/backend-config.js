(() => {
  const STORAGE_KEY = "backendUrl";
  const LEGACY_BACKEND_URL = "https://leetmesh.ishaan-dandekar.workers.dev";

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

  async function getConfiguredBackendUrl() {
    const existingLink = await chrome.storage.local.get([
      "backendUrl",
      "linkToken",
      "linkedBackendUrl",
    ]);

    // Preserve links created by earlier releases without choosing a default
    // backend for new extension users.
    if (
      existingLink.linkToken &&
      !existingLink.backendUrl &&
      !existingLink.linkedBackendUrl
    ) {
      await chrome.storage.local.set({
        backendUrl: LEGACY_BACKEND_URL,
        linkedBackendUrl: LEGACY_BACKEND_URL,
      });
      return LEGACY_BACKEND_URL;
    }

    const stored = await chrome.storage.local.get(STORAGE_KEY);
    if (!stored[STORAGE_KEY]) return null;

    try {
      return normalizeBackendUrl(stored[STORAGE_KEY]);
    } catch {
      return null;
    }
  }

  async function getLinkedBackendUrl() {
    const stored = await chrome.storage.local.get("linkedBackendUrl");
    if (!stored.linkedBackendUrl) return null;

    try {
      return normalizeBackendUrl(stored.linkedBackendUrl);
    } catch {
      return null;
    }
  }

  function originPermission(url) {
    return `${normalizeBackendUrl(url)}/*`;
  }

  globalThis.LeetMeshConfig = {
    getConfiguredBackendUrl,
    getLinkedBackendUrl,
    normalizeBackendUrl,
    originPermission,
  };
})();
