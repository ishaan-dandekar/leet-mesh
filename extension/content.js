const USER_STATUS_QUERY = `
  query UserStatus {
    userStatus {
      username
      isSignedIn
    }
  }
`;

async function getCurrentLeetCodeUser() {
  const response = await fetch("/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify({
      query: USER_STATUS_QUERY,
      variables: {},
    }),
  });

  if (!response.ok) {
    throw new Error(`LeetCode returned HTTP ${response.status}`);
  }

  const payload = await response.json();
  return payload?.data?.userStatus;
}

function getCurrentProblem() {
  const match = window.location.pathname.match(/^\/problems\/([^/]+)/);

  if (!match) {
    return null;
  }

  const slug = match[1];
  const title =
    document.querySelector("h1")?.textContent?.trim() ||
    document.title.replace(/\s*-\s*LeetCode.*$/i, "").trim() ||
    slug;

  return { slug, title };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "getLeetCodeUser") {
    getCurrentLeetCodeUser()
      .then((status) => {
        if (!status?.isSignedIn || !status?.username) {
          sendResponse({
            ok: false,
            error: "You are not signed in to LeetCode.",
          });
          return;
        }

        sendResponse({
          ok: true,
          username: status.username,
        });
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Could not read your LeetCode account.",
        });
      });

    return true;
  }

  if (message?.type === "getCurrentProblem") {
    sendResponse({
      ok: true,
      problem: getCurrentProblem(),
    });
    return;
  }
});
