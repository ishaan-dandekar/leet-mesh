const WORKER_URL = "https://leetmesh.ishaan-dandekar.workers.dev";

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

let detectedUsername = null;
let linkToken = null;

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
    linkButton.disabled = false;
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

  linkToken = stored.linkToken || null;

  if (stored.leetcodeUsername && linkToken) {
    showLinked(stored.leetcodeUsername);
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

  linkButton.disabled = true;
  setStatus("Linking…");

  try {
    const response = await fetch(WORKER_URL + "/api/link/claim", {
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
      linkedAt: Date.now(),
    });

    linkToken = body.linkToken;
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
  if (!linkToken) {
    setStatus("This browser link is unavailable. Run /link in Discord and link the account again.");
    await chrome.storage.local.remove(["leetcodeUsername", "linkedAt"]);
    showLinking();
    await detectUser();
    return;
  }

  unlinkButton.disabled = true;
  setStatus("Unlinking…");

  try {
    const response = await fetch(WORKER_URL + "/api/link/unlink", {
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
        await chrome.storage.local.remove(["linkToken", "leetcodeUsername", "linkedAt"]);
      }
      throw new Error(body?.error || "Unlinking failed.");
    }

    linkToken = null;
    await chrome.storage.local.remove(["linkToken", "leetcodeUsername", "linkedAt"]);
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

linkButton.addEventListener("click", claimLink);
unlinkButton.addEventListener("click", unlinkCurrentAccount);

refreshView().catch((error) => {
  setStatus(error instanceof Error ? error.message : "Could not load LeetMesh.");
});
