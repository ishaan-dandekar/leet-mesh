import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(
  new URL("../extension/backend-config.js", import.meta.url),
  "utf8",
);

function loadConfig(values = {}) {
  const context = {
    URL,
    chrome: {
      storage: {
        local: {
          async get(keys) {
            if (Array.isArray(keys)) {
              return Object.fromEntries(keys.map((key) => [key, values[key]]));
            }
            return { [keys]: values[keys] };
          },
          async set(nextValues) {
            Object.assign(values, nextValues);
          },
        },
      },
    },
  };

  vm.createContext(context);
  vm.runInContext(source, context);
  return context.LeetMeshConfig;
}

test("normalizes a community HTTPS origin", () => {
  const config = loadConfig();
  assert.equal(
    config.normalizeBackendUrl(" https://mesh.example.workers.dev/ "),
    "https://mesh.example.workers.dev",
  );
});

test("rejects non-HTTPS, credentialed, and path-based backend URLs", () => {
  const config = loadConfig();
  for (const value of [
    "http://mesh.example.workers.dev",
    "https://user:pass@mesh.example.workers.dev",
    "https://mesh.example.workers.dev/api",
    "https://mesh.example.workers.dev/?other=host",
  ]) {
    assert.throws(() => config.normalizeBackendUrl(value));
  }
});

test("migrates a configured backend into an unlinked community", async () => {
  const config = loadConfig({ backendUrl: "https://mesh.example.workers.dev/" });
  const communities = await config.getCommunities();
  const origin = "https://mesh.example.workers.dev";
  assert.deepEqual(Object.keys(communities), [origin]);
  assert.equal(communities[origin].backendUrl, origin);
  assert.equal(communities[origin].session, null);
});

test("ignores an invalid stored backend URL", async () => {
  const config = loadConfig({ backendUrl: "http://mesh.example.workers.dev" });
  assert.deepEqual(Object.keys(await config.getCommunities()), []);
});

test("resolves a legacy link to its previous backend without setting a default for new users", async () => {
  const freshConfig = loadConfig();
  assert.deepEqual(Object.keys(await freshConfig.getCommunities()), []);

  const values = { linkToken: "a".repeat(64), leetcodeUsername: "linked-user" };
  const config = loadConfig(values);
  const communities = await config.getCommunities();
  const origin = "https://leetmesh.ishaan-dandekar.workers.dev";
  assert.deepEqual(Object.keys(communities), [origin]);
  assert.equal(communities[origin].backendUrl, origin);
  assert.equal(communities[origin].session.backendUrl, origin);
  assert.equal(communities[origin].session.unlinkToken, values.linkToken);
  assert.equal(communities[origin].session.leetcodeUsername, values.leetcodeUsername);
});

test("keeps the separately selected backend unlinked when migrating a flat browser link", async () => {
  const config = loadConfig({
    backendUrl: "https://selected.example/",
    linkedBackendUrl: "https://linked.example/",
    linkToken: "b".repeat(64),
    leetcodeUsername: "linked-user",
  });
  const communities = await config.getCommunities();
  assert.equal(communities["https://selected.example"].session, null);
  assert.equal(communities["https://linked.example"].session.backendUrl, "https://linked.example");
});

test("prefers the persisted community map to obsolete single-server settings", async () => {
  const origin = "https://mesh.example";
  const config = loadConfig({
    communityLinks: { version: 1, entries: {
      [origin]: { backendUrl: origin, name: "Mesh", session: null, sharingSince: null },
    } },
    backendUrl: "https://old.example/",
    linkToken: "c".repeat(64),
    leetcodeUsername: "old-user",
  });
  const communities = await config.getCommunities();
  assert.deepEqual(Object.keys(communities), [origin]);
  assert.equal(communities[origin].name, "Mesh");
  assert.equal(communities[origin].sharingSince, null);
});

test("builds an exact optional host permission for the selected origin", () => {
  const config = loadConfig();
  assert.equal(
    config.originPermission("https://mesh.example.workers.dev"),
    "https://mesh.example.workers.dev/*",
  );
});
