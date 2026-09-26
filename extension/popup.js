const WORKER_URL = "https://leetmesh.ishaan-dandekar.workers.dev";

const codeInput = document.getElementById("code");
const unlinkCodeInput = document.getElementById("unlinkCode");
const usernameEl = document.getElementById("username");
const linkedUsernameEl = document.getElementById("linkedUsername");
const linkButton = document.getElementById("link");
const unlinkButton = document.getElementById("unlink");
const legacyUnlinkButton = document.getElementById("unlinkLegacy");
const linkView = document.getElementById("linkView");
const linkedView = document.getElementById("linkedView");
const legacyUnlinkView = document.getElementById("legacyUnlinkView");
const statusEl = document.getElementById("status");

let detectedUsername = null;
let linkToken = null;

function setStatus(message) {
  statusEl.textContent = message;
}

function showLinked(username) {
  linkedUsernameEl.textContent = username;
  linkedView.classList.remove("hidden");
  linkView.classList.add("hidden");
  legacyUnlinkView.classList.add("hidden");
}

function showLinking() {
  linkedView.classList.add("hidden");
  linkView.classList.remove("hidden");
  legacyUnlinkView.classList.add("hidden");
}

function showLegacyUnlink() {
  linkedView.classList.add("hidden");
  linkView.classList.remove("hidden");
  legacyUnlinkView.classList.remove("hidden");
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

async function refreshView() {
  const stored = await chrome.storage.local.get([
    "leetcodeUsername",
    "linkToken",
  ]);

  linkToken = stored.linkToken || null;

  if (stored.leetcodeUsername && linkToken) {
    showLinked(stored.leetcodeUsername);
    return;
  }

  showLinking();
  await detectUser();

  if (stored.leetcodeUsername && !linkToken) {
    showLegacyUnlink();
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
    setStatus("Linked successfully as " + detectedUsername + ".");
    showLinked(detectedUsername);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Linking failed.");
    linkButton.disabled = false;
  }
}

async function unlinkCurrentAccount() {
  if (!linkToken) {
    showLegacyUnlink();
    setStatus("This link was created before extension unlink sessions were added. Use /link in the linked Discord account to generate a one-time recovery code.");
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

async function unlinkLegacyAccount() {
  const code = unlinkCodeInput.value.trim().toUpperCase();

  if (!/^[A-Z0-9]{8}$/.test(code)) {
    setStatus("Enter the 8-character /link code from the Discord account currently linked.");
    return;
  }

  if (!detectedUsername) {
    setStatus("Open LeetCode while signed in to the account you want to unlink.");
    return;
  }

  legacyUnlinkButton.disabled = true;
  setStatus("Unlinking…");

  try {
    const response = await fetch(WORKER_URL + "/api/link/unlink-with-code", {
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
      throw new Error(body?.error || "Unlinking failed.");
    }

    await chrome.storage.local.remove(["linkToken", "leetcodeUsername", "linkedAt"]);
    unlinkCodeInput.value = "";
    setStatus("Unlinked " + body.leetcodeUsername + ".");
    showLinking();
    await detectUser();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Unlinking failed.");
    legacyUnlinkButton.disabled = false;
  }
}

codeInput.addEventListener("input", () => {
  codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

unlinkCodeInput.addEventListener("input", () => {
  unlinkCodeInput.value = unlinkCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

linkButton.addEventListener("click", claimLink);
unlinkButton.addEventListener("click", unlinkCurrentAccount);
unlinkLegacyButton.addEventListener("click", unlinkLegacyAccount);

refreshView().catch((error) => {
  setStatus(error instanceof Error ? error.message : "Could not load LeetMesh.");
});
