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

test("reads and normalizes the configured backend", async () => {
  const config = loadConfig({ backendUrl: "https://mesh.example.workers.dev/" });
  assert.equal(await config.getConfiguredBackendUrl(), "https://mesh.example.workers.dev");
});

test("ignores an invalid stored backend URL", async () => {
  const config = loadConfig({ backendUrl: "http://mesh.example.workers.dev" });
  assert.equal(await config.getConfiguredBackendUrl(), null);
});

test("migrates an existing link to its previous backend without setting a default for new users", async () => {
  const freshConfig = loadConfig();
  assert.equal(await freshConfig.getConfiguredBackendUrl(), null);

  const values = { linkToken: "existing-token" };
  const config = loadConfig(values);
  assert.equal(
    await config.getConfiguredBackendUrl(),
    "https://leetmesh.ishaan-dandekar.workers.dev",
  );
  assert.equal(values.linkedBackendUrl, values.backendUrl);
});

test("builds an exact optional host permission for the selected origin", () => {
  const config = loadConfig();
  assert.equal(
    config.originPermission("https://mesh.example.workers.dev"),
    "https://mesh.example.workers.dev/*",
  );
});
