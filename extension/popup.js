const codeInput = document.getElementById("code");
const usernameEl = document.getElementById("username");
const linkedUsernameEl = document.getElementById("linkedUsername");
const linkedProblemEl = document.getElementById("linkedProblem");
const linkButton = document.getElementById("link");
const unlinkButton = document.getElementById("unlink");
const linkView = document.getElementById("linkView");
const linkedView = document.getElementById("linkedView");
const statusEl = document.getElementById("status");
const problemEl = document.getElementById("problem");
const backendStatusEl = document.getElementById("backendStatus");
const configureBackendLink = document.getElementById("configureBackend");

let detectedUsername = null;
let linkToken = null;
let configuredBackendUrl = null;
let linkedBackendUrl = null;

function setStatus(message) {
  statusEl.textContent = message;
}

function showLinked(username) {
  linkedUsernameEl.textContent = username;
  linkedView.classList.remove("hidden");
  linkView.classList.add("hidden");
}

function showLinking() {
  linkedView.classList.add("hidden");
  linkView.classList.remove("hidden");
}

async function detectProblem() {
  const tabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });

  const tab = tabs[0];

  if (!tab?.url?.startsWith("https://leetcode.com/problems/")) {
    linkedProblemEl.textContent = "Open a LeetCode problem page.";
    problemEl.textContent = "Open a LeetCode problem page.";
    return;
  }

  const match = new URL(tab.url).pathname.match(/^\/problems\/([^/]+)/);

  if (!match) {
    linkedProblemEl.textContent = "Open a LeetCode problem page.";
    problemEl.textContent = "Open a LeetCode problem page.";
    return;
  }

  const title =
    tab.title?.replace(/\s*-\s*LeetCode.*$/i, "").trim() || match[1];

  linkedProblemEl.textContent = title;
  problemEl.textContent = title;
}

async function detectUser() {
  const tabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });

  const tab = tabs[0];

  if (!tab?.id) {
    usernameEl.textContent = "Open a LeetCode problem page first.";
    return;
  }

  try {
    const result = await chrome.tabs.sendMessage(tab.id, {
      type: "getLeetCodeUser",
    });

    if (!result?.ok) {
      usernameEl.textContent = result?.error || "Could not detect your LeetCode account.";
      return;
    }

    detectedUsername = result.username;
    usernameEl.textContent = result.username;
    linkButton.disabled = !configuredBackendUrl;
  } catch {
    usernameEl.textContent = "Open a LeetCode problem page first.";
  }
}

let refreshTimer = null;

async function refreshCurrentProblem() {
  await detectProblem();
}

function startDynamicUpdates() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
  }

  refreshTimer = setInterval(() => {
    refreshCurrentProblem().catch(() => {});
  }, 1000);
}

async function refreshView() {
  const stored = await chrome.storage.local.get([
    "leetcodeUsername",
    "linkToken",
  ]);

  configuredBackendUrl = await LeetMeshConfig.getConfiguredBackendUrl();
  linkedBackendUrl = (await LeetMeshConfig.getLinkedBackendUrl()) || configuredBackendUrl;
  linkToken = stored.linkToken || null;
  backendStatusEl.textContent = configuredBackendUrl
    ? `Community server: ${new URL(configuredBackendUrl).host}`
    : "Set your community's backend URL in settings to link an account.";

  if (stored.leetcodeUsername && linkToken && linkedBackendUrl) {
    showLinked(stored.leetcodeUsername);
    backendStatusEl.textContent = `Linked community: ${new URL(linkedBackendUrl).host}`;
    await detectProblem();
    startDynamicUpdates();
    return;
  }

  showLinking();
  await detectUser();
  startDynamicUpdates();

  // Discard stale pre-token local state.
  if (stored.leetcodeUsername && !linkToken) {
    await chrome.storage.local.remove(["leetcodeUsername", "linkedAt"]);
  }
}

async function claimLink() {
  const code = codeInput.value.trim().toUpperCase();

  if (!/^[A-Z0-9]{8}$/.test(code)) {
    setStatus("Enter the 8-character code from Discord.");
    return;
  }

  if (!detectedUsername) {
    setStatus("A signed-in LeetCode account is required.");
    return;
  }

  if (!configuredBackendUrl) {
    setStatus("Configure your community backend before linking.");
    linkButton.disabled = true;
    return;
  }

  linkButton.disabled = true;
  setStatus("Linking…");

  try {
    const response = await fetch(configuredBackendUrl + "/api/link/claim", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code,
        leetcodeUsername: detectedUsername,
      }),
    });

    const body = await response.json();

    if (!response.ok || !body.ok) {
      throw new Error(body?.error || "Linking failed.");
    }

    await chrome.storage.local.set({
      leetcodeUsername: detectedUsername,
      linkToken: body.linkToken,
      linkedBackendUrl: configuredBackendUrl,
      linkedAt: Date.now(),
    });

    linkToken = body.linkToken;
    linkedBackendUrl = configuredBackendUrl;
    codeInput.value = "";
    setStatus(
      body.restored
        ? "Existing link restored as " + detectedUsername + "."
        : "Linked successfully as " + detectedUsername + ".",
    );
    showLinked(detectedUsername);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Linking failed.");
    linkButton.disabled = false;
  }
}

async function unlinkCurrentAccount() {
  const unlinkBackendUrl = linkedBackendUrl || configuredBackendUrl;

  if (!unlinkBackendUrl) {
    setStatus("Set the community backend you linked to before unlinking.");
    return;
  }

  if (!linkToken) {
    setStatus("This browser link is unavailable. Run /link in Discord and link the account again.");
    await chrome.storage.local.remove(["leetcodeUsername", "linkedBackendUrl", "linkedAt"]);
    showLinking();
    await detectUser();
    return;
  }

  const permission = LeetMeshConfig.originPermission(unlinkBackendUrl);
  if (!(await chrome.permissions.contains({ origins: [permission] }))) {
    setStatus("Open backend settings and save this server to grant Chrome access before unlinking.");
    return;
  }

  unlinkButton.disabled = true;
  setStatus("Unlinking…");

  try {
    const response = await fetch(unlinkBackendUrl + "/api/link/unlink", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ linkToken }),
    });

    const body = await response.json();

    if (!response.ok || !body.ok) {
      if (response.status === 401) {
        linkToken = null;
        linkedBackendUrl = null;
        await chrome.storage.local.remove(["linkToken", "leetcodeUsername", "linkedBackendUrl", "linkedAt"]);
      }
      throw new Error(body?.error || "Unlinking failed.");
    }

    linkToken = null;
    linkedBackendUrl = null;
    await chrome.storage.local.remove(["linkToken", "leetcodeUsername", "linkedBackendUrl", "linkedAt"]);
    setStatus("Unlinked " + body.leetcodeUsername + ".");
    showLinking();
    await detectUser();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Unlinking failed.");
    unlinkButton.disabled = false;
  }
}

codeInput.addEventListener("input", () => {
  codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

configureBackendLink.addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});

linkButton.addEventListener("click", claimLink);
unlinkButton.addEventListener("click", unlinkCurrentAccount);

refreshView().catch((error) => {
  setStatus(error instanceof Error ? error.message : "Could not load LeetMesh.");
});
