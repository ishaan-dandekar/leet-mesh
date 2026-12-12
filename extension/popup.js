const picker = document.getElementById("communityPicker");
const select = document.getElementById("community");
const communityHint = document.getElementById("communityHint");
const communityDetails = document.getElementById("communityDetails");
const communityName = document.getElementById("communityName");
const communityOrigin = document.getElementById("communityOrigin");
const accessStatus = document.getElementById("accessStatus");
const codeInput = document.getElementById("code");
const usernameEl = document.getElementById("username");
const linkedAccount = document.getElementById("linkedAccount");
const linkedUsernameEl = document.getElementById("linkedUsername");
const linkedStatusEl = document.getElementById("linkedStatus");
const linkButton = document.getElementById("link");
const linkHelp = document.getElementById("linkHelp");
const sharingChoice = document.getElementById("sharingChoice");
const shareActivity = document.getElementById("shareActivity");
const relinkButton = document.getElementById("relink");
const unlinkButton = document.getElementById("unlink");
const toggleSharingButton = document.getElementById("toggleSharing");
const cancelRelinkButton = document.getElementById("cancelRelink");
const linkView = document.getElementById("linkView");
const linkedView = document.getElementById("linkedView");
const statusEl = document.getElementById("status");
const manageCommunities = document.getElementById("manageCommunities");
const LEETCODE_URL = "https://leetcode.com/";

let communities = [];
let selectedOrigin = "";
let detectedUsername = null;
let accountStatus = "checking";
let activeTabId = null;
let relinking = false;
let busy = false;
let ready = false;
let viewRequest = 0;
let accountRequest = 0;

async function request(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (!response?.ok) {
    throw new Error(response?.error || "LeetMesh could not complete the request.");
  }
  return response;
}

function selectedCommunity() {
  return communities.find((community) => community.backendUrl === selectedOrigin);
}

function accessLabel(community) {
  if (!community.hasAccess) return "restore access";
  if (community.revoked) return "relink needed";
  if (!community.linkId) return "ready to link";
  return community.sharingEnabled ? "sharing enabled" : "sharing paused";
}

function renderChoices() {
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select a community";
  select.replaceChildren(placeholder);

  for (const community of communities) {
    const option = document.createElement("option");
    option.value = community.backendUrl;
    const host = new URL(community.backendUrl).host;
    const label = community.name ? `${community.name} (${host})` : host;
    option.textContent = `${label} · ${accessLabel(community)}`;
    select.append(option);
  }
  select.value = selectedOrigin;
}

function linkedStatus(community) {
  if (community.revoked) {
    return "This link is no longer active. Sharing is paused. Relink with a fresh code or unlink this account.";
  }
  if (!community.sharingEnabled) return "Sharing is paused for this community.";
  if (!community.hasAccess) return "Sharing is paused until you restore browser access.";
  if (accountStatus === "signed-out") return "Sharing is paused while you’re signed out of LeetCode.";
  if (accountStatus === "unavailable") return "Sharing is paused if LeetMesh can’t verify your LeetCode sign-in.";
  if (detectedUsername && detectedUsername !== community.leetcodeUsername) {
    return `Sharing is paused while you’re signed in as ${detectedUsername}. Switch back or relink this community.`;
  }
  if (!detectedUsername) return "Sharing is enabled. Open any LeetCode page to check your sign-in.";
  return "Sharing is enabled for this community.";
}

function render() {
  const community = selectedCommunity();
  picker.classList.toggle("hidden", communities.length === 0);
  communityHint.textContent = ready && !communities.length
    ? "Add a community in settings to link."
    : ready ? "" : "Loading communities…";
  communityHint.classList.toggle("hidden", ready && communities.length > 0);
  communityDetails.classList.toggle("hidden", !community);
  select.disabled = busy;
  if (!community) return;

  const linked = Boolean(community.linkId);
  const showLinkForm = community.hasAccess && (!linked || relinking);
  communityName.textContent = community.name || new URL(community.backendUrl).host;
  communityOrigin.textContent = community.backendUrl;
  accessStatus.textContent = community.hasAccess ? "" : "Restore Chrome access in Manage communities.";
  accessStatus.classList.toggle("hidden", community.hasAccess);
  linkedView.classList.toggle("hidden", !linked);
  linkedAccount.classList.toggle("hidden", community.revoked);
  linkView.classList.toggle("hidden", !showLinkForm);
  linkedUsernameEl.textContent = community.leetcodeUsername || "Unknown";
  linkedStatusEl.textContent = linked ? linkedStatus(community) : "";
  relinkButton.classList.toggle("hidden", relinking);
  relinkButton.disabled = busy || !community.hasAccess;
  unlinkButton.disabled = busy || !community.hasAccess;
  toggleSharingButton.disabled = busy || (!community.sharingEnabled && (!community.hasAccess || community.revoked));
  toggleSharingButton.textContent = community.sharingEnabled ? "Pause sharing" : "Enable sharing";
  codeInput.disabled = busy;
  linkButton.disabled = busy || !detectedUsername;
  sharingChoice.classList.toggle("hidden", relinking);
  shareActivity.disabled = busy || relinking;
  cancelRelinkButton.classList.toggle("hidden", !relinking);
  cancelRelinkButton.disabled = busy;
  usernameEl.textContent = detectedUsername || ({
    checking: "Checking…",
    "signed-out": "Sign in to LeetCode.",
    unavailable: "Could not detect your account. Reload the LeetCode page and reopen this popup.",
    "off-site": "Open any LeetCode page while signed in.",
  })[accountStatus];
  if (relinking) {
    linkButton.textContent = "Relink account";
    linkHelp.textContent = "Use a fresh code from the same Discord account. Your sharing setting stays the same.";
  } else {
    linkButton.textContent = shareActivity.checked ? "Link and share activity" : "Link without sharing";
    const notice = community.revoked ? "This browser’s link is no longer valid. Use a fresh code. " : "";
    linkHelp.textContent = notice + (shareActivity.checked
      ? "The Discord panel will show your name, problem links and topics. You can pause anytime."
      : "Sharing will stay paused until you enable it.");
  }
}

async function refreshCommunities() {
  const view = ++viewRequest;
  const state = await request("leetmesh:get-state");
  if (view !== viewRequest) return;

  const previous = selectedCommunity();
  communities = state.communities;
  if (!selectedCommunity()) selectedOrigin = "";
  const current = selectedCommunity();
  if (current?.linkId !== previous?.linkId || current?.hasAccess !== previous?.hasAccess) {
    relinking = false;
    shareActivity.checked = true;
    codeInput.value = "";
  }
  ready = true;
  renderChoices();
  render();
}

async function refreshAccount() {
  const check = ++accountRequest;
  let status = "unavailable";
  let username = null;
  let tabId = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id && tab.url?.startsWith(LEETCODE_URL)) {
      tabId = tab.id;
      const user = await chrome.tabs.sendMessage(tabId, { type: "getLeetCodeUser" });
      if (user?.ok && typeof user.username === "string") {
        username = user.username;
        status = "signed-in";
      } else if (user?.signedOut) {
        status = "signed-out";
      }
    } else {
      status = "off-site";
    }
  } catch {
    // A page can navigate or unload while the popup is checking.
  }

  if (check !== accountRequest) return;
  detectedUsername = username;
  accountStatus = status;
  activeTabId = tabId;
  render();
}

function showLoadError(error) {
  statusEl.textContent = error.message || "Could not load your LeetMesh communities.";
}

async function performAction(pendingMessage, action) {
  const community = selectedCommunity();
  if (busy || !community) return;
  const context = { backendUrl: community.backendUrl, linkId: community.linkId };
  busy = true;
  render();
  statusEl.textContent = pendingMessage;

  try {
    statusEl.textContent = await action(context, community);
  } catch (error) {
    showLoadError(error);
  } finally {
    await refreshCommunities().catch(showLoadError);
    busy = false;
    render();
  }
}

function setRelinking(value) {
  relinking = value;
  codeInput.value = "";
  statusEl.textContent = "";
  render();
  if (value) codeInput.focus();
}

manageCommunities.addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});

select.addEventListener("change", () => {
  selectedOrigin = select.value;
  shareActivity.checked = true;
  setRelinking(false);
});

shareActivity.addEventListener("change", render);

codeInput.addEventListener("input", () => {
  codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

linkView.addEventListener("submit", (event) => {
  event.preventDefault();
  if (linkButton.disabled) return;
  const code = codeInput.value.trim();
  if (!/^[A-Z0-9]{8}$/.test(code)) {
    statusEl.textContent = "Enter the 8-character code from this community.";
    return;
  }

  performAction(relinking ? "Relinking…" : "Linking…", async (context) => {
    try {
      const result = await request("leetmesh:claim", {
        ...context,
        code,
        shareActivity: shareActivity.checked,
        leetcodeUsername: detectedUsername,
        tabId: activeTabId,
      });
      codeInput.value = "";
      relinking = false;
      if (context.linkId) return `Relinked as ${result.leetcodeUsername}.`;
      const sharingStatus = result.sharingEnabled ? "New problem visits will be shared." : "Sharing is paused.";
      return `Linked as ${result.leetcodeUsername}. ${sharingStatus}`;
    } catch (error) {
      await refreshAccount();
      throw error;
    }
  });
});

relinkButton.addEventListener("click", () => setRelinking(true));
cancelRelinkButton.addEventListener("click", () => setRelinking(false));

toggleSharingButton.addEventListener("click", () => {
  performAction("Updating sharing…", async (context, community) => {
    const enabled = !community.sharingEnabled;
    await request("leetmesh:set-sharing", { ...context, enabled });
    return enabled ? "Sharing starts with new problem visits." : "Sharing paused for this community.";
  });
});

unlinkButton.addEventListener("click", () => {
  performAction("Unlinking…", async (context) => {
    const result = await request("leetmesh:unlink", context);
    return result.disconnected
      ? "Disconnected this browser. Use /unlink in that Discord server to remove any pairing that still exists."
      : "Unlinked your accounts for this community.";
  });
});

function handleCommunityChange() {
  if (!busy) refreshCommunities().catch(showLoadError);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.communityLinks) handleCommunityChange();
});
chrome.permissions.onAdded.addListener(handleCommunityChange);
chrome.permissions.onRemoved.addListener(handleCommunityChange);

refreshCommunities().catch(showLoadError);
request("leetmesh:check-links").catch(showLoadError);
refreshAccount();
