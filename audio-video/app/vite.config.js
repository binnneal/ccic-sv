import { copyFile, lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import { defineConfig } from "vite";
import setupSchema from "../configuration/setup.schema.json" with { type: "json" };
import { resolvePhysicalLayout, validateLogicalLayout } from "./src/layouts.js";
import { validateSetupData } from "./src/validation-core.js";
import { getLogicalEntities, isPhysicalFloorPlanDevice } from "./src/configuration-model.js";
import {
  CONFIG_PR_PATHS,
  createConfigurationPullRequest,
  previewConfigurationPullRequest
} from "./src/github-pull-request.js";
import { handleCommentsApi } from "../worker/src/comments-api.js";

const appDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(appDirectory, "../..");
const configFiles = [
  { key: "setup", path: "audio-video/configuration/ccic-sv-setup.json" },
  { key: "logicalLayout", path: "audio-video/configuration/logical-layout.json" },
  { key: "physicalLayout", path: "audio-video/configuration/physical-layout.json" }
];
const configPaths = new Map(configFiles.map((file) => [
  file.key,
  resolve(repositoryRoot, file.path)
]));
const configPathSet = new Set(configPaths.values());
const statusPaths = configFiles.map((file) => file.path);
const MAX_BODY_BYTES = 2 * 1024 * 1024;
let lastConfigurationPr = null;

function resolveBuildCommitSha() {
  const fromEnv = (process.env.GITHUB_SHA || "").trim();
  if (/^[0-9a-f]{7,40}$/i.test(fromEnv)) return fromEnv.slice(0, 7).toLowerCase();
  try {
    const sha = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd: repositoryRoot,
      encoding: "utf8"
    }).trim();
    if (/^[0-9a-f]{7,40}$/i.test(sha)) return sha.toLowerCase();
  } catch {}
  return "local";
}

function createNodeSqliteD1Adapter(sqliteDb) {
  return {
    prepare(sql) {
      let bound = [];
      const stmtApi = {
        bind(...params) {
          bound = params;
          return stmtApi;
        },
        async first() {
          const stmt = sqliteDb.prepare(sql);
          return stmt.get(...bound) ?? null;
        },
        async all() {
          const stmt = sqliteDb.prepare(sql);
          return { results: stmt.all(...bound) };
        },
        async run() {
          const stmt = sqliteDb.prepare(sql);
          const info = stmt.run(...bound);
          return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
        }
      };
      return stmtApi;
    }
  };
}

function localCommentsDevServer() {
  let dbAdapter = null;
  let devSecrets = null;

  async function ensureDevEnv() {
    if (!dbAdapter) {
      const schemaSql = await readFile(resolve(appDirectory, "../worker/schema.sql"), "utf8");
      const sqliteDb = new DatabaseSync(resolve(appDirectory, ".local-comments.sqlite"));
      sqliteDb.exec(schemaSql);
      dbAdapter = createNodeSqliteD1Adapter(sqliteDb);
    }
    if (!devSecrets) {
      const passcode = process.env.CCIC_DEV_PASSCODE || randomBytes(6).toString("hex");
      const sessionSecret = process.env.CCIC_DEV_SESSION_SECRET || randomBytes(32).toString("hex");
      if (!process.env.CCIC_DEV_PASSCODE) {
        console.warn(`[local-comments] Generated ephemeral local dev passcode (set CCIC_DEV_PASSCODE to customize): ${passcode}`);
      }
      devSecrets = { TEAM_PASSCODE: passcode, SESSION_SECRET: sessionSecret };
    }
    return {
      DB: dbAdapter,
      ...devSecrets,
      ALLOWED_READ_ORIGINS: "http://127.0.0.1:4173,https://binnneal.github.io"
    };
  }

  return {
    name: "ccic-sv-local-comments-api",
    configureServer(server) {
      void ensureDevEnv().catch((err) => {
        console.error("[local-comments] Failed to initialize local SQLite dev DB:", err?.message || err);
      });
      server.middlewares.use("/api/comments", (request, response) => {
        if (!isLoopback(request)) {
          sendJson(response, 403, { error: "Local dev comments API is loopback-only." });
          return;
        }
        (async () => {
          const env = await ensureDevEnv();
          const fullUrl = `http://${request.headers.host || "127.0.0.1:4173"}/api/comments${request.url || ""}`;
          const method = request.method || "GET";
          let bodyBuf;
          if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
            const chunks = [];
            let size = 0;
            for await (const chunk of request) {
              size += chunk.length;
              if (size > 32 * 1024) {
                sendJson(response, 413, { error: "Request body is too large." });
                return;
              }
              chunks.push(chunk);
            }
            bodyBuf = Buffer.concat(chunks);
          }
          const headers = new Headers();
          for (const [k, v] of Object.entries(request.headers)) {
            if (Array.isArray(v)) headers.set(k, v.join(", "));
            else if (typeof v === "string") headers.set(k, v);
          }
          const webReq = new Request(fullUrl, { method, headers, body: bodyBuf });
          const webRes = await handleCommentsApi(webReq, env);
          response.statusCode = webRes.status;
          for (const [k, v] of webRes.headers.entries()) {
            response.setHeader(k, v);
          }
          const out = Buffer.from(await webRes.arrayBuffer());
          response.end(out);
        })().catch((err) => {
          if (!response.headersSent) {
            sendJson(response, 500, { error: err?.message || "Local comments API error." });
          }
        });
      });
    }
  };
}

function localConfigEditor() {
  return {
    name: "ccic-sv-local-config-editor",
    handleHotUpdate({ file }) {
      if (configPathSet.has(resolve(file))) return [];
    },
    configureServer(server) {
      server.middlewares.use("/api", (request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        const apiPaths = ["/config", "/status", "/config-pr-preview", "/config-pr"];
        if (!apiPaths.includes(path)) {
          next();
          return;
        }
        if (!isLoopback(request)) {
          sendJson(response, 403, { error: "The local editor is available only from this computer." });
          return;
        }

        const handleRequest = async () => {
          if (request.method === "GET" && path === "/config") {
            sendJson(response, 200, await readConfiguration());
            return;
          }
          if (request.method === "GET" && path === "/status") {
            sendJson(response, 200, readRepositoryStatus());
            return;
          }
          if ((path === "/config-pr-preview" || path === "/config-pr") && !isSameOrigin(request)) {
            sendJson(response, 403, { error: "GitHub PR operations must come from this local app." });
            return;
          }
          if (request.method === "GET" && path === "/config-pr-preview") {
            const preview = await previewConfigurationPullRequest({
              repository: getGithubRepository(),
              token: process.env.CCIC_GITHUB_TOKEN,
              files: await readPullRequestFiles()
            });
            sendJson(response, 200, preview);
            return;
          }
          if (request.method === "POST" && path === "/config") {
            if (!isSameOrigin(request)) {
              sendJson(response, 403, { error: "Configuration writes must come from this local app." });
              return;
            }
            const body = await readRequestJson(request);
            sendJson(response, 200, await saveConfiguration(body));
            return;
          }
          if (request.method === "POST" && path === "/config-pr") {
            const body = await readRequestJson(request);
            if (!body || typeof body !== "object" || Array.isArray(body)) {
              const error = new Error("The pull-request request must be a JSON object.");
              error.statusCode = 400;
              throw error;
            }
            const pullRequest = await createConfigurationPullRequest({
              repository: getGithubRepository(),
              token: process.env.CCIC_GITHUB_TOKEN,
              files: await readPullRequestFiles(),
              expectedVersions: body.expectedVersions,
              expectedBaseSha: body.expectedBaseSha,
              title: body.title,
              body: body.body
            });
            lastConfigurationPr = pullRequest;
            sendJson(response, 201, pullRequest);
            return;
          }
          const allowedMethods = path === "/config" ? "GET, POST"
            : path === "/config-pr" ? "POST" : "GET";
          response.setHeader("Allow", allowedMethods);
          sendJson(response, 405, { error: "Method not allowed." });
        };

        handleRequest().catch((error) => {
          if (response.headersSent) return;
          sendJson(response, error.statusCode ?? 500, {
            error: error.message || "The local configuration operation failed.",
            ...(error.errors ? { errors: error.errors } : {})
          });
        });
      });
    }
  };
}

async function readConfiguration() {
  const contents = await Promise.all(configFiles.map(async ({ key }) => {
    const text = await readFile(configPaths.get(key), "utf8");
    return [key, { data: JSON.parse(text), hash: hash(text) }];
  }));
  const files = Object.fromEntries(contents);
  return {
    setup: files.setup.data,
    logicalLayout: files.logicalLayout.data,
    physicalLayout: files.physicalLayout.data,
    versions: Object.fromEntries(contents.map(([key, file]) => [key, file.hash]))
  };
}

async function saveConfiguration(body) {
  const { setup, logicalLayout, physicalLayout, expectedVersions } = body ?? {};
  const candidate = { setup, logicalLayout, physicalLayout };
  const errors = validateConfiguration(candidate);
  if (errors.length) {
    const error = new Error("Configuration validation failed; files were not written.");
    error.statusCode = 422;
    error.errors = errors;
    throw error;
  }

  const current = await readConfiguration();
  for (const { key } of configFiles) {
    if (expectedVersions?.[key] !== current.versions[key]) {
      const error = new Error(`The ${key} file changed outside the editor. Reload the latest configuration before saving.`);
      error.statusCode = 409;
      throw error;
    }
  }

  const writes = configFiles.map(({ key }) => ({
    path: configPaths.get(key),
    content: `${JSON.stringify(candidate[key], null, 2)}\n`
  }));
  await writeFilesAtomically(writes);
  lastConfigurationPr = null;
  return readConfiguration();
}

async function readPullRequestFiles() {
  const parsed = {};
  const files = await Promise.all(configFiles.map(async ({ key, path }) => {
    const content = await readFile(configPaths.get(key), "utf8");
    parsed[key] = JSON.parse(content);
    return { path, content, version: hash(content) };
  }));
  const errors = validateConfiguration(parsed);
  if (errors.length) {
    const error = new Error("Configuration validation failed; no pull request was created.");
    error.statusCode = 422;
    error.errors = errors;
    throw error;
  }
  if (files.some((file) => !CONFIG_PR_PATHS.includes(file.path))) {
    throw new Error("The pull request contains a file outside the approved configuration paths.");
  }
  return files;
}

function getGithubRepository() {
  let remote;
  try {
    remote = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd: repositoryRoot,
      encoding: "utf8"
    }).trim();
  } catch (error) {
    throw new Error(`Could not read the origin GitHub remote: ${error.message}`);
  }
  const normalized = remote.replace(/^git@github\.com:/i, "https://github.com/");
  let url;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error("The origin remote must be a GitHub URL.");
  }
  if (url.hostname !== "github.com") throw new Error("The origin remote must point to github.com.");
  const repository = url.pathname.replace(/^\/|\/$/g, "").replace(/\.git$/i, "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("The origin remote must use the GitHub owner/repository format.");
  }
  return repository;
}

function validateConfiguration({ setup, logicalLayout, physicalLayout }) {
  if (!setup || !logicalLayout || !physicalLayout) return ["All three configuration documents are required."];
  const errors = validateSetupData(setup, setupSchema);
  if (!setup.site || !Array.isArray(setup.devices)) return errors;
  errors.push(...validateLogicalLayout(logicalLayout, getLogicalEntities(setup), setup.site.id, setup.connections));
  const devicesById = new Map(setup.devices.map((device) => [device.id, device]));
  try {
    const resolved = resolvePhysicalLayout(physicalLayout);
    for (const zone of resolved.zones) {
      if (zone.zone && !setup.site.zones?.includes(zone.zone)) {
        errors.push(`/zones/${zone.id}/zone: unknown site zone "${zone.zone}"`);
      }
    }
    for (const placement of resolved.resolvedPlacements) {
      const device = devicesById.get(placement.deviceId);
      if (!device) errors.push(`/placements/${placement.id}: unknown device ID "${placement.deviceId}"`);
      else if (!isPhysicalFloorPlanDevice(device)) {
        errors.push(`/placements/${placement.id}: logical or inline device "${placement.deviceId}" cannot be placed on the physical floor plan`);
      }
    }
  } catch (error) {
    errors.push(`/physical-layout: ${error.message}`);
  }
  return errors;
}

async function writeFilesAtomically(writes) {
  const transactionId = randomUUID();
  const entries = writes.map(({ path, content }) => ({
    path,
    tempPath: `${path}.${transactionId}.tmp`,
    backupPath: `${path}.${transactionId}.bak`,
    content
  }));
  const backedUp = [];
  const replaced = [];

  try {
    for (const entry of entries) {
      const details = await lstat(entry.path);
      if (!details.isFile() || details.isSymbolicLink()) {
        throw new Error(`Refusing to replace non-regular configuration file: ${entry.path}`);
      }
      await copyFile(entry.path, entry.backupPath);
      backedUp.push(entry);
      await writeFile(entry.tempPath, entry.content, { encoding: "utf8", flag: "wx" });
    }
    for (const entry of entries) {
      await rename(entry.tempPath, entry.path);
      replaced.push(entry);
    }
  } catch (error) {
    for (const entry of replaced.reverse()) {
      const backup = backedUp.find((item) => item.path === entry.path);
      if (backup) await rename(backup.backupPath, entry.path);
    }
    throw new Error(`Could not save all configuration files; previous files were restored. ${error.message}`);
  } finally {
    for (const entry of entries) {
      await rm(entry.tempPath, { force: true });
      await rm(entry.backupPath, { force: true });
    }
  }
}

function readRepositoryStatus() {
  try {
    const output = execFileSync("git", [
      "status", "--porcelain=v1", "--untracked-files=all", "--", ...statusPaths
    ], { cwd: repositoryRoot, encoding: "utf8" });
    const files = output.split("\n").filter(Boolean).map((line) => ({
      status: line.slice(0, 2).trim(),
      path: line.slice(3).replace(/^"|"$/g, "")
    }));
    const diff = execFileSync("git", [
      "diff", "--no-ext-diff", "--no-color", "--unified=2", "HEAD", "--", ...statusPaths
    ], { cwd: repositoryRoot, encoding: "utf8", maxBuffer: 1024 * 1024 });
    return { gitAvailable: true, files, diff, pullRequest: lastConfigurationPr };
  } catch (error) {
    return {
      gitAvailable: false,
      files: [],
      diff: "",
      pullRequest: lastConfigurationPr,
      error: error.message || "Git status could not be read."
    };
  }
}

async function readRequestJson(request) {
  const declaredLength = Number(request.headers["content-length"] ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    const error = new Error("Configuration payload is too large.");
    error.statusCode = 413;
    throw error;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      const error = new Error("Configuration payload is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("The configuration request is not valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

function isLoopback(request) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress);
}

function isSameOrigin(request) {
  const originValue = request.headers.origin;
  if (!originValue && request.headers["sec-fetch-site"] === "same-origin") {
    try {
      const referer = new URL(request.headers.referer);
      return referer.protocol === "http:" && referer.host === request.headers.host;
    } catch {
      return false;
    }
  }
  try {
    const origin = new URL(originValue);
    return origin.protocol === "http:" && origin.host === request.headers.host;
  } catch {
    return false;
  }
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(body);
}

function precompiledSetupSchemaPlugin() {
  const virtualId = "virtual:setup-schema-validator";
  const resolvedId = `\0${virtualId}`;
  return {
    name: "ccic-sv-precompiled-schema",
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      const ajv = new Ajv2020({ allErrors: true, strict: false, code: { source: true, esm: true } });
      const validate = ajv.compile(setupSchema);
      return standaloneCode(ajv, validate).replaceAll(
        'require("ajv/dist/runtime/ucs2length").default',
        "((str) => Array.from(String(str)).length)"
      );
    }
  };
}

export default defineConfig({
  base: "./",
  define: {
    __APP_COMMIT_SHA__: JSON.stringify(resolveBuildCommitSha()),
    __COMMENTS_HOST_URL__: JSON.stringify((process.env.VITE_COMMENTS_HOST_URL || "https://ccic-sv-comments.ccic-sv.workers.dev").trim()),
    __GITHUB_PAGES_URL__: JSON.stringify((process.env.VITE_GITHUB_PAGES_URL || "https://binnneal.github.io/ccic-sv/").trim()),
    __HOST_ROLE__: JSON.stringify((process.env.VITE_HOST_ROLE || "auto").trim())
  },
  plugins: [precompiledSetupSchemaPlugin(), localConfigEditor(), localCommentsDevServer()],
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
    watch: {
      ignored: [...configPathSet, resolve(appDirectory, ".local-comments.sqlite*")]
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  }
});
