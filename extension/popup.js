const WORKER_URL = "https://leetmesh.ishaan-dandekar.workers.dev";

const codeInput = document.getElementById("code");
const usernameEl = document.getElementById("username");
const linkButton = document.getElementById("link");
const statusEl = document.getElementById("status");

let detectedUsername = null;

function setStatus(message) {
  statusEl.textContent = message;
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
    const response = await fetch(`${WORKER_URL}/api/link/claim`, {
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
      linkedAt: Date.now(),
    });

    setStatus(`Linked successfully as ${detectedUsername}.`);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Linking failed.");
    linkButton.disabled = false;
  }
}

codeInput.addEventListener("input", () => {
  codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});

linkButton.addEventListener("click", claimLink);

detectUser().catch((error) => {
  usernameEl.textContent =
    error instanceof Error ? error.message : "Could not detect your LeetCode account.";
});
