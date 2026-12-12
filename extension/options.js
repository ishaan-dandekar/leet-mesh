const form = document.getElementById("settingsForm");
const urlInput = document.getElementById("backendUrl");
const nameInput = document.getElementById("communityName");
const saveButton = document.getElementById("save");
const statusEl = document.getElementById("status");
const emptyCommunities = document.getElementById("emptyCommunities");
const list = document.getElementById("communities");

let communities = [];
let ready = false;
let busy = false;
let viewRequest = 0;

async function request(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (!response?.ok) {
    throw new Error(response?.error || "Could not complete the request.");
  }
  return response;
}

function actionButton(text, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.disabled = busy;
  button.addEventListener("click", action);
  return button;
}

function renderCommunity(community) {
  const item = document.createElement("li");
  const name = document.createElement("h3");
  name.textContent = community.name || new URL(community.backendUrl).host;
  const url = document.createElement("code");
  url.dir = "ltr";
  url.textContent = community.backendUrl;
  const status = document.createElement("p");
  status.className = "community-status";
  status.textContent = community.linkId
    ? `Linked as ${community.leetcodeUsername || "unknown"} · ${community.sharingEnabled ? "Sharing enabled" : "Sharing paused"}`
    : "Ready to link in the popup.";
  if (community.revoked) status.textContent = "Link inactive · Reconnect in the popup.";
  if (!community.hasAccess) status.textContent += " · Chrome access needed";

  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(actionButton("Edit name", () => {
    urlInput.value = community.backendUrl;
    nameInput.value = community.name || "";
    nameInput.focus();
  }));
  if (!community.hasAccess) {
    actions.append(actionButton("Restore access", () => saveCommunity(community.backendUrl)));
  }
  if (!community.linkId) {
    actions.append(actionButton("Remove", () => removeCommunity(community.backendUrl)));
  }

  item.append(name, url, status, actions);
  return item;
}

function render() {
  list.replaceChildren(...communities.map(renderCommunity));
  emptyCommunities.hidden = communities.length > 0;
  emptyCommunities.textContent = ready ? "No communities saved yet." : "Loading communities…";
  saveButton.disabled = busy || !ready;
  urlInput.disabled = busy;
  nameInput.disabled = busy;
}

async function refreshCommunities() {
  const view = ++viewRequest;
  const state = await request("leetmesh:get-state");
  if (view !== viewRequest) return;
  communities = state.communities;
  ready = true;
  render();
}

function showError(error) {
  statusEl.textContent = error.message || "Could not load your LeetMesh settings.";
}

async function performAction(pendingMessage, action) {
  busy = true;
  render();
  statusEl.textContent = pendingMessage;

  try {
    statusEl.textContent = await action();
  } catch (error) {
    showError(error);
  } finally {
    await refreshCommunities().catch(showError);
    busy = false;
    render();
  }
}

function saveCommunity(backendUrl, name) {
  if (busy || !ready) return;

  let permissionRequest;
  try {
    // Chrome requires the permission request to start in the click or submit handler.
    permissionRequest = chrome.permissions.request({
      origins: [LeetMeshConfig.originPermission(backendUrl)],
    });
  } catch (error) {
    showError(error);
    return;
  }

  performAction("Checking Chrome access…", async () => {
    if (!(await permissionRequest)) throw new Error("Chrome did not grant access to that server.");
    const data = name === undefined ? { backendUrl } : { backendUrl, name };
    await request("leetmesh:add-server", data);
    if (name !== undefined) form.reset();
    const host = new URL(backendUrl).host;
    return name === undefined ? `Restored access to ${host}.` : `Saved ${host}.`;
  });
}

function removeCommunity(backendUrl) {
  if (busy) return;
  performAction("Removing community…", async () => {
    await request("leetmesh:remove-server", { backendUrl });
    return `Removed ${new URL(backendUrl).host}.`;
  });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    const backendUrl = LeetMeshConfig.normalizeBackendUrl(urlInput.value);
    saveCommunity(backendUrl, nameInput.value.trim());
  } catch (error) {
    showError(error);
  }
});

function handleCommunityChange() {
  if (!busy) refreshCommunities().catch(showError);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.communityLinks) handleCommunityChange();
});
chrome.permissions.onAdded.addListener(handleCommunityChange);
chrome.permissions.onRemoved.addListener(handleCommunityChange);

refreshCommunities().catch(showError);
request("leetmesh:check-links").catch(showError);
