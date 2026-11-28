const form = document.getElementById("settingsForm");
const urlInput = document.getElementById("backendUrl");
const saveButton = document.getElementById("save");
const statusEl = document.getElementById("status");
let currentSettings = null;

saveButton.disabled = true;

function setStatus(message) {
  statusEl.textContent = message;
}

async function loadSettings() {
  await LeetMeshConfig.getConfiguredBackendUrl();
  const stored = await chrome.storage.local.get(["backendUrl", "linkToken", "linkedBackendUrl"]);
  currentSettings = stored;
  if (stored.backendUrl) urlInput.value = stored.backendUrl;

  if (stored.linkToken && stored.linkedBackendUrl) {
    const permission = LeetMeshConfig.originPermission(stored.linkedBackendUrl);
    const hasAccess = await chrome.permissions.contains({ origins: [permission] });
    setStatus(
      hasAccess
        ? `This browser is linked to ${stored.linkedBackendUrl}. Unlink it before changing communities.`
        : `This browser is linked to ${stored.linkedBackendUrl}. Save this URL to restore access, then unlink before changing communities.`,
    );
  }

  saveButton.disabled = false;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!currentSettings) {
    setStatus("Settings are still loading. Try again in a moment.");
    return;
  }

  let backendUrl;
  let permissionRequest;
  try {
    backendUrl = LeetMeshConfig.normalizeBackendUrl(urlInput.value);
    const currentUrl = currentSettings.linkedBackendUrl || currentSettings.backendUrl;

    if (currentSettings.linkToken && currentUrl) {
      const linkedOrigin = LeetMeshConfig.normalizeBackendUrl(currentUrl);
      if (backendUrl !== linkedOrigin) {
        throw new Error("Unlink this browser from its current community before changing the backend.");
      }
    }

    // Request before any await so Chrome associates the prompt with this Save click.
    permissionRequest = chrome.permissions.request({
      origins: [LeetMeshConfig.originPermission(backendUrl)],
    });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not validate the backend URL.");
    return;
  }

  saveButton.disabled = true;
  setStatus("Checking server access…");

  try {
    const granted = await permissionRequest;
    if (!granted) throw new Error("Chrome did not grant access to that server. You can try again when ready.");

    const stored = await chrome.storage.local.get(["backendUrl", "linkToken", "linkedBackendUrl"]);
    const latestCurrentUrl = stored.linkedBackendUrl || stored.backendUrl;
    if (stored.linkToken && latestCurrentUrl) {
      const latestLinkedOrigin = LeetMeshConfig.normalizeBackendUrl(latestCurrentUrl);
      if (backendUrl !== latestLinkedOrigin) {
        throw new Error("Unlink this browser from its current community before changing the backend.");
      }
    }

    await chrome.storage.local.set({ backendUrl });
    currentSettings = { ...stored, backendUrl };

    const previousUrl = stored.backendUrl;
    if (previousUrl) {
      try {
        const previousOrigin = LeetMeshConfig.normalizeBackendUrl(previousUrl);
        if (previousOrigin !== backendUrl && previousOrigin !== stored.linkedBackendUrl) {
          const removed = await chrome.permissions.remove({
            origins: [LeetMeshConfig.originPermission(previousOrigin)],
          });
          if (!removed) {
            setStatus(`Saved ${new URL(backendUrl).host}, but Chrome kept access to the previous server.`);
            return;
          }
        }
      } catch {
        setStatus(`Saved ${new URL(backendUrl).host}, but Chrome could not remove the previous server permission.`);
        return;
      }
    }

    setStatus(`Saved. LeetMesh can now contact ${new URL(backendUrl).host}.`);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not save the backend URL.");
  } finally {
    saveButton.disabled = false;
  }
});

loadSettings().catch(() => setStatus("Could not load LeetMesh settings."));
