import { getLogicalEntities } from "./configuration-model.js";
import { getLogicalUnitMap } from "./layouts.js";

export const GITHUB_OWNER = "binnneal";
export const GITHUB_REPO_NAME = "ccic-sv";
export const GITHUB_REPO = `${GITHUB_OWNER}/${GITHUB_REPO_NAME}`;
export const DEFAULT_GITHUB_PAGES_URL = `https://${GITHUB_OWNER}.github.io/${GITHUB_REPO_NAME}/`;

const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;
const THREAD_ID_RE = /^[1-9][0-9]{0,8}$/;
const SAFE_PAGE_SET = new Set(["physical", "logical", "network", "inventory"]);

export function isValidCommitSha(value) {
  return typeof value === "string" && COMMIT_SHA_RE.test(value.trim());
}

export function isValidThreadId(value) {
  return THREAD_ID_RE.test(String(value ?? "").trim());
}

export function isSafeHostUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function fnv1a32(str, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function computeConfigFingerprint(setup, logicalLayout, physicalLayout) {
  const payload = JSON.stringify({ setup, logicalLayout, physicalLayout });
  const a = fnv1a32(payload, 0x811c9dc5);
  const b = fnv1a32(payload, 0x9e3779b1);
  return `${a}${b.slice(0, 4)}`;
}

function formatCoord(n) {
  const rounded = Math.round(Number(n) * 10) / 10;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

// The comments database only allows its original views, so Network targets are stored as Logical ones with a prefix.
const NETWORK_TARGET_PREFIX = "network.";

export function toStoredAnchor(anchor) {
  if (anchor?.view !== "network") return { view: anchor?.view, targetId: anchor?.targetId ?? null };
  return { view: "logical", targetId: `${NETWORK_TARGET_PREFIX}${anchor.targetId}` };
}

export function fromStoredThread(thread) {
  if (thread?.view !== "logical" || !String(thread.targetId ?? "").startsWith(NETWORK_TARGET_PREFIX)) return thread;
  return { ...thread, view: "network", targetId: thread.targetId.slice(NETWORK_TARGET_PREFIX.length) };
}

export function anchorSimilarityKey(anchor) {
  if (!anchor) return "";
  if (anchor.targetType === "general") return "general";
  if (anchor.view === "physical" && anchor.targetType === "spot") {
    const rx = Math.round(Number(anchor.x ?? 0));
    const ry = Math.round(Number(anchor.y ?? 0));
    return `physical:spot:${anchor.zoneId ?? anchor.targetId}@${rx},${ry}`;
  }
  return `${anchor.view}:${anchor.targetType}:${anchor.targetId ?? ""}`;
}

export function findDuplicateOpenThreads(anchor, threads = []) {
  const key = anchorSimilarityKey(anchor);
  if (!key || key === "general") return [];
  return (Array.isArray(threads) ? threads : []).filter(
    (thread) => thread?.status === "open" && anchorSimilarityKey(thread) === key
  );
}

export function resolveCommentAnchor(comment, context) {
  const { setup, physicalResolved, logicalPositions = {}, edgeMidpoints = new Map() } = context ?? {};
  const devicesById = new Map((setup?.devices ?? []).map((d) => [d.id, d]));
  const entities = setup ? getLogicalEntities(setup) : [];
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const unitById = getLogicalUnitMap(entities);
  const connById = new Map((setup?.connections ?? []).map((c) => [c.id, c]));
  const zoneById = new Map((physicalResolved?.zones ?? []).map((z) => [z.id, z]));
  const passiveById = new Map((physicalResolved?.passiveObjects ?? []).map((p) => [p.id, p]));

  if (!comment || comment.targetType === "general") {
    return { resolved: true, status: "general", view: "general", label: comment?.snapshot || "General" };
  }

  if (comment.view === "physical") {
    if (comment.targetType === "spot") {
      const zone = zoneById.get(comment.zoneId ?? comment.targetId);
      if (!zone) {
        return { resolved: false, status: "outdated", view: "physical", reason: `Zone "${comment.zoneId ?? comment.targetId}" no longer exists.` };
      }
      const halfW = zone.width / 2;
      const halfH = zone.height / 2;
      const rawX = Number(comment.x);
      const rawY = Number(comment.y);
      const clampedX = Math.max(-halfW, Math.min(halfW, rawX));
      const clampedY = Math.max(-halfH, Math.min(halfH, rawY));
      const clamped = Math.abs(clampedX - rawX) > 0.05 || Math.abs(clampedY - rawY) > 0.05;
      return {
        resolved: true,
        status: clamped ? "clamped" : "matched",
        view: "physical",
        point: { x: zone.center.x + clampedX, y: zone.center.y + clampedY },
        zoneId: zone.id,
        label: `${zone.label} (${formatCoord(clampedX)}, ${formatCoord(clampedY)} ft)`
      };
    }

    if (comment.targetType === "placement") {
      const placement = physicalResolved?.placementsById?.get(comment.targetId);
      if (placement) {
        const device = devicesById.get(placement.deviceId);
        return {
          resolved: true,
          status: "matched",
          view: "physical",
          point: { x: placement.center.x, y: placement.center.y },
          placementId: placement.id,
          deviceId: placement.deviceId,
          label: placement.label ? `${device?.name ?? placement.deviceId} · ${placement.label}` : (device?.name ?? placement.deviceId)
        };
      }
      if (comment.fallbackDeviceId) {
        const fallbackList = physicalResolved?.placementsByDeviceId?.get(comment.fallbackDeviceId) ?? [];
        const fallbackDevice = devicesById.get(comment.fallbackDeviceId);
        if (fallbackList.length > 0) {
          return {
            resolved: true,
            status: "fallback-device",
            view: "physical",
            point: { x: fallbackList[0].center.x, y: fallbackList[0].center.y },
            placementId: fallbackList[0].id,
            deviceId: comment.fallbackDeviceId,
            label: fallbackDevice?.name ?? comment.fallbackDeviceId,
            reason: "Original marker was re-placed; attached to its device group."
          };
        }
        if (fallbackDevice) {
          return {
            resolved: true,
            status: "fallback-device",
            view: "device",
            deviceId: fallbackDevice.id,
            label: fallbackDevice.name,
            reason: "Marker is no longer on the floor plan; open in Device view."
          };
        }
      }
      return { resolved: false, status: "outdated", view: "physical", reason: `Marker "${comment.targetId}" no longer exists.` };
    }

    if (comment.targetType === "zone") {
      const zone = zoneById.get(comment.targetId);
      if (!zone) return { resolved: false, status: "outdated", view: "physical", reason: `Zone "${comment.targetId}" no longer exists.` };
      return { resolved: true, status: "matched", view: "physical", point: { x: zone.center.x, y: zone.center.y }, zoneId: zone.id, label: zone.label };
    }

    if (comment.targetType === "passive") {
      const passive = passiveById.get(comment.targetId);
      if (!passive) return { resolved: false, status: "outdated", view: "physical", reason: `Fixture "${comment.targetId}" no longer exists.` };
      return { resolved: true, status: "matched", view: "physical", point: { x: passive.center.x, y: passive.center.y }, passiveId: passive.id, label: passive.label };
    }

    if (comment.targetType === "device") {
      const list = physicalResolved?.placementsByDeviceId?.get(comment.targetId) ?? [];
      const device = devicesById.get(comment.targetId);
      if (list.length > 0) {
        return { resolved: true, status: "matched", view: "physical", point: { x: list[0].center.x, y: list[0].center.y }, placementId: list[0].id, deviceId: comment.targetId, label: device?.name ?? comment.targetId };
      }
      if (device) {
        return { resolved: true, status: "fallback-device", view: "device", deviceId: device.id, label: device.name, reason: "Device is not currently placed on the floor plan." };
      }
      return { resolved: false, status: "outdated", view: "physical", reason: `Device "${comment.targetId}" no longer exists.` };
    }
  }

  if (comment.view === "network") {
    const point = context?.networkPoints?.get(`${comment.targetType}:${comment.targetId}`);
    if (!point) return { resolved: false, status: "outdated", view: "network", reason: `Network item "${comment.targetId}" no longer exists.` };
    return {
      resolved: true,
      status: "matched",
      view: "network",
      point: { x: point.x, y: point.y },
      ...(comment.targetType === "connection" ? { connectionId: comment.targetId } : { deviceId: comment.targetId }),
      label: point.label
    };
  }

  if (comment.view === "logical") {
    if (comment.targetType === "connection") {
      const conn = connById.get(comment.targetId);
      if (!conn) return { resolved: false, status: "outdated", view: "logical", reason: `Connection "${comment.targetId}" no longer exists.` };
      const routedMid = edgeMidpoints.get(conn.id);
      if (routedMid) {
        return { resolved: true, status: "matched", view: "logical", point: routedMid, connectionId: conn.id, label: `${conn.id} (${conn.protocol})` };
      }
      const fromUnit = unitById.get(conn.from.split(".")[0]);
      const toUnit = unitById.get(conn.to.split(".")[0]);
      const p1 = logicalPositions[fromUnit];
      const p2 = logicalPositions[toUnit];
      if (p1 && p2) {
        return {
          resolved: true,
          status: "matched",
          view: "logical",
          point: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
          connectionId: conn.id,
          label: `${conn.id} (${conn.protocol})`
        };
      }
      return { resolved: true, status: "matched", view: "logical", point: null, connectionId: conn.id, label: `${conn.id} (${conn.protocol})` };
    }

    if (comment.targetType === "device" || comment.targetType === "software") {
      const entity = entityById.get(comment.targetId);
      if (!entity) return { resolved: false, status: "outdated", view: "logical", reason: `Entity "${comment.targetId}" no longer exists.` };
      if (entity.category === "converter") {
        const transported = (setup?.connections ?? []).find((c) => c.viaDeviceId === entity.id);
        if (transported && edgeMidpoints.get(transported.id)) {
          return { resolved: true, status: "matched", view: "logical", point: edgeMidpoints.get(transported.id), deviceId: entity.id, label: entity.name };
        }
      }
      const unitId = unitById.get(entity.id) ?? entity.id;
      const pos = logicalPositions[unitId] ?? logicalPositions[entity.id];
      const isHostedApp = Boolean(entity.hostDeviceId && entity.hostDeviceId !== entity.id);
      return {
        resolved: true,
        status: "matched",
        view: "logical",
        point: pos ? { x: pos.x, y: isHostedApp ? pos.y + 24 : pos.y } : null,
        deviceId: entity.id,
        label: entity.name
      };
    }
  }

  if (comment.view === "device") {
    const device = devicesById.get(comment.targetId);
    if (!device) return { resolved: false, status: "outdated", view: "device", reason: `Device "${comment.targetId}" no longer exists.` };
    return { resolved: true, status: "matched", view: "device", deviceId: device.id, label: device.name };
  }

  return { resolved: false, status: "outdated", view: comment.view, reason: "Comment anchor could not be matched." };
}

export function buildRawHistoricalConfigUrls(commitSha) {
  if (!isValidCommitSha(commitSha)) {
    throw new Error("Invalid Git commit SHA.");
  }
  const sha = commitSha.trim().toLowerCase();
  const base = `https://raw.githubusercontent.com/${GITHUB_REPO}/${sha}/audio-video/configuration`;
  return {
    sha,
    setup: `${base}/ccic-sv-setup.json`,
    logicalLayout: `${base}/logical-layout.json`,
    physicalLayout: `${base}/physical-layout.json`
  };
}

export function buildCommentsHostUrl(commentsHostBase, { threadId = null, page = null, openComments = true } = {}) {
  if (!isSafeHostUrl(commentsHostBase)) return null;
  const url = new URL(commentsHostBase.trim());
  if (threadId && isValidThreadId(threadId)) {
    url.searchParams.set("thread", String(threadId).trim());
  } else if (openComments) {
    url.searchParams.set("comments", "open");
  }
  if (page && SAFE_PAGE_SET.has(page)) {
    url.searchParams.set("page", page);
  }
  return url.toString();
}

export function buildGitHubPagesReturnUrl(githubPagesBase = DEFAULT_GITHUB_PAGES_URL, { page = null } = {}) {
  const base = isSafeHostUrl(githubPagesBase) ? githubPagesBase.trim() : DEFAULT_GITHUB_PAGES_URL;
  const url = new URL(base);
  if (page && SAFE_PAGE_SET.has(page)) {
    url.searchParams.set("page", page);
  }
  return url.toString();
}

export function formatOpenThreadsChecklist(threads = [], hostBase = "") {
  const open = (Array.isArray(threads) ? threads : []).filter((t) => t.status === "open");
  const lines = [`### CCIC-SV Open Map Comments (${open.length})`, ""];
  for (const t of open) {
    const link = hostBase ? buildCommentsHostUrl(hostBase, { threadId: t.id }) : null;
    const ref = link ? `[#${t.id}](${link})` : `#${t.id}`;
    lines.push(`- [ ] ${ref} **(${t.snapshot})** — ${t.body} *(${t.author})*`);
  }
  return lines.join("\n");
}
