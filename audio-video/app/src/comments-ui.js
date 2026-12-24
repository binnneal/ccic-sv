import {
  DEFAULT_GITHUB_PAGES_URL,
  buildCommentsHostUrl,
  buildGitHubPagesReturnUrl,
  buildRawHistoricalConfigUrls,
  computeConfigFingerprint,
  findDuplicateOpenThreads,
  formatOpenThreadsChecklist,
  isSafeHostUrl,
  isValidCommitSha,
  isValidThreadId,
  resolveCommentAnchor
} from "./comments-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const DRAWER_WIDE_KEY = "ccic_sv_comments_drawer_wide_v1";

function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function autoSizeTextarea(textarea) {
  if (!textarea) return;
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(340, Math.max(96, textarea.scrollHeight))}px`;
}

function formatShortDate(iso) {
  if (!iso || typeof iso !== "string") return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return iso.slice(0, 10);
  }
}

export function createCommentsController(host) {
  const hostRole = typeof __HOST_ROLE__ === "string" ? __HOST_ROLE__ : "auto";
  const configuredCommentsHost = typeof __COMMENTS_HOST_URL__ === "string" ? __COMMENTS_HOST_URL__.trim() : "";
  const configuredPagesUrl = typeof __GITHUB_PAGES_URL__ === "string" && isSafeHostUrl(__GITHUB_PAGES_URL__)
    ? __GITHUB_PAGES_URL__.trim()
    : DEFAULT_GITHUB_PAGES_URL;

  const isGitHubPagesOrigin = () => {
    if (hostRole === "github-pages") return true;
    if (hostRole === "comments-worker") return false;
    return window.location.hostname.endsWith("github.io");
  };

  const isCommentsWorkerOrigin = () => {
    if (hostRole === "comments-worker") return true;
    return window.location.hostname.endsWith("workers.dev");
  };

  const cState = {
    drawerOpen: false,
    drawerExpanded: false,
    commentMode: false,
    filter: "open", // "open" | "resolved" | "all"

    // Live D1 threads & summary count
    threads: [],
    threadsLoading: false,
    threadsLoaded: false,
    threadsError: "",
    remoteOpenCount: null, // Used on GitHub Pages header badge

    // Auth state (NEVER stored in localStorage — strictly in-memory, hydrated from HttpOnly cookie via /auth/session)
    unlocked: false,
    authorName: null,
    csrfToken: null,
    unlockPromptOpen: false,
    unlockPendingAction: null,
    unlockAuthorDraft: "",
    unlockError: "",
    unlockSubmitting: false,

    // Active thread & inline editors
    activeThreadId: null,
    pendingScroll: null, // { type: "thread", threadId, align: "top" | "ensure", pulse, instant?, focusSelector? } | { type: "top", instant?, focusSelector? }
    composer: null, // { anchor, text, hint, duplicateThreadId, submitting }
    editingThreadId: null,
    editingThreadText: "",
    replyDrafts: {}, // { [threadId]: string }
    replySubmittingId: null,
    confirmDeleteThreadId: null,
    confirmDeleteReplyId: null,

    notice: "",
    historicalLoading: false,
    historicalError: ""
  };

  let pendingScrollRaf = null;
  let pulseTimeoutId = null;

  function requestDrawerScroll(spec) {
    cState.pendingScroll = spec;
  }

  function schedulePendingDrawerScroll() {
    if (pendingScrollRaf !== null) {
      window.cancelAnimationFrame(pendingScrollRaf);
      pendingScrollRaf = null;
    }
    if (!cState.pendingScroll) return;
    pendingScrollRaf = window.requestAnimationFrame(() => {
      pendingScrollRaf = null;
      const spec = cState.pendingScroll;
      cState.pendingScroll = null;
      if (!spec) return;
      const body = document.querySelector("#feedback-drawer .feedback-drawer-body");
      if (!body) return;

      if (spec.type === "top") {
        body.scrollTo({ top: 0, behavior: spec.instant ? "auto" : "smooth" });
        if (spec.focusSelector) {
          const focusEl = body.querySelector(spec.focusSelector);
          if (focusEl) {
            focusEl.focus({ preventScroll: true });
            if (focusEl.tagName === "TEXTAREA") autoSizeTextarea(focusEl);
          }
        }
        return;
      }

      if (spec.type === "thread" && spec.threadId !== null && spec.threadId !== undefined) {
        const card = body.querySelector(`[data-thread-card-id="${CSS.escape(String(spec.threadId))}"]`);
        if (!card) return;
        const bodyRect = body.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        const topMargin = 8;
        const bottomMargin = 10;

        if (spec.align === "top") {
          const targetTop = Math.max(0, body.scrollTop + (cardRect.top - bodyRect.top) - topMargin);
          body.scrollTo({ top: targetTop, behavior: spec.instant ? "auto" : "smooth" });
        } else {
          const relTop = cardRect.top - bodyRect.top;
          const relBottom = cardRect.bottom - bodyRect.top;
          if (relTop < topMargin) {
            const targetTop = Math.max(0, body.scrollTop + relTop - topMargin);
            body.scrollTo({ top: targetTop, behavior: "smooth" });
          } else if (relBottom > bodyRect.height - bottomMargin) {
            const overflow = relBottom - (bodyRect.height - bottomMargin);
            const maxUpward = Math.max(0, relTop - topMargin);
            const delta = Math.min(overflow, maxUpward);
            if (delta > 1) {
              body.scrollTo({ top: body.scrollTop + delta, behavior: "smooth" });
            }
          }
        }

        if (spec.pulse) {
          card.classList.remove("is-just-focused");
          void card.offsetWidth;
          card.classList.add("is-just-focused");
          if (pulseTimeoutId !== null) window.clearTimeout(pulseTimeoutId);
          pulseTimeoutId = window.setTimeout(() => {
            pulseTimeoutId = null;
            card.classList.remove("is-just-focused");
          }, 1150);
        }

        if (spec.focusSelector) {
          const focusEl = card.querySelector(spec.focusSelector);
          if (focusEl) {
            focusEl.focus({ preventScroll: true });
          }
        }
      }
    });
  }

  function selectThreadFromView(thread, resolved) {
    cState.activeThreadId = thread.id;
    cState.confirmDeleteThreadId = null;
    cState.confirmDeleteReplyId = null;
    cState.drawerOpen = true;
    if (
      (cState.filter === "open" && thread.status === "resolved") ||
      (cState.filter === "resolved" && thread.status === "open")
    ) {
      cState.filter = "all";
    }
    setUrlThreadParam(thread.id);
    requestDrawerScroll({ type: "thread", threadId: thread.id, align: "top", pulse: true });
    host.onPinSelected(thread, resolved);
  }

  function selectThreadFromDrawer(thread, resolution, { refocusMap = true } = {}) {
    cState.activeThreadId = thread.id;
    cState.confirmDeleteThreadId = null;
    cState.confirmDeleteReplyId = null;
    setUrlThreadParam(thread.id);
    requestDrawerScroll({ type: "thread", threadId: thread.id, align: "ensure", pulse: false });
    if (refocusMap && resolution.resolved && resolution.view !== "general") {
      host.focusResolvedFeedback(thread, resolution);
    } else {
      renderDrawer();
    }
  }

  try {
    cState.drawerExpanded = window.localStorage.getItem(DRAWER_WIDE_KEY) === "1";
  } catch {
    cState.drawerExpanded = false;
  }

  function currentBuildCommit() {
    return typeof __APP_COMMIT_SHA__ === "string" ? __APP_COMMIT_SHA__ : "local";
  }

  function currentConfigHash() {
    const { setup, logicalLayout, physicalLayout } = host.getConfig();
    return computeConfigFingerprint(setup, logicalLayout, physicalLayout);
  }

  function saveDrawerWidthPref() {
    try {
      window.localStorage.setItem(DRAWER_WIDE_KEY, cState.drawerExpanded ? "1" : "0");
    } catch {}
  }

  function setUrlThreadParam(threadId) {
    if (isGitHubPagesOrigin()) return;
    try {
      const url = new URL(window.location.href);
      if (threadId && isValidThreadId(threadId)) {
        url.searchParams.set("thread", String(threadId));
        url.searchParams.delete("comments");
      } else {
        url.searchParams.delete("thread");
      }
      window.history.replaceState({}, "", url.toString());
    } catch {}
  }

  function syncBodyClasses() {
    const shell = document.querySelector(".app-shell");
    if (shell) {
      shell.classList.toggle("comment-mode-active", cState.commentMode);
      shell.classList.toggle("feedback-drawer-open", cState.drawerOpen);
      shell.classList.toggle("feedback-drawer-expanded", cState.drawerOpen && cState.drawerExpanded);
    }
  }

  function showNotice(message) {
    cState.notice = message;
    renderDrawer();
  }

  async function copyTextSafe(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    try {
      const ta = el("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function getVisibleThreads() {
    if (cState.filter === "open") return cState.threads.filter((t) => t.status === "open");
    if (cState.filter === "resolved") return cState.threads.filter((t) => t.status === "resolved");
    return cState.threads;
  }

  function resolveVisibleThreads() {
    const ctx = host.getResolutionContext();
    return getVisibleThreads().map((thread) => ({
      thread,
      resolved: resolveCommentAnchor(thread, ctx)
    }));
  }

  async function apiFetch(path, { method = "GET", body = undefined } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && cState.csrfToken) {
      headers["X-CSRF-Token"] = cState.csrfToken;
    }
    const res = await fetch(path, {
      method,
      headers,
      credentials: "same-origin",
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        cState.unlocked = false;
        cState.csrfToken = null;
      }
      const err = new Error(data.error || `Request failed (HTTP ${res.status}).`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function loadSession() {
    if (isGitHubPagesOrigin()) return;
    try {
      const data = await apiFetch("/api/comments/auth/session");
      cState.unlocked = Boolean(data.unlocked);
      cState.authorName = data.authorName || null;
      cState.csrfToken = data.csrfToken || null;
      if (cState.authorName && !cState.unlockAuthorDraft) {
        cState.unlockAuthorDraft = cState.authorName;
      }
    } catch {
      cState.unlocked = false;
      cState.csrfToken = null;
    }
  }

  async function loadThreads({ silent = false } = {}) {
    if (isGitHubPagesOrigin()) return;
    if (!silent) cState.threadsLoading = true;
    cState.threadsError = "";
    if (!silent) renderDrawer();
    try {
      const data = await apiFetch("/api/comments/threads?status=all");
      cState.threads = Array.isArray(data.threads) ? data.threads : [];
      cState.threadsLoaded = true;
      cState.threadsLoading = false;
      host.onFeedbackChanged();
    } catch (err) {
      cState.threadsLoading = false;
      cState.threadsError = err?.message || "Could not load comments.";
      renderDrawer();
    }
  }

  async function loadRemoteSummaryBadge() {
    if (!isGitHubPagesOrigin() || !isSafeHostUrl(configuredCommentsHost)) return;
    try {
      const url = new URL("/api/comments/summary", configuredCommentsHost).toString();
      const res = await fetch(url, { mode: "cors", credentials: "omit" });
      if (!res.ok) return;
      const data = await res.json();
      if (Number.isFinite(Number(data.openCount))) {
        cState.remoteOpenCount = Number(data.openCount);
        host.onHeaderRefresh();
      }
    } catch {
      // Optional badge — fail silently if Worker is offline or not yet deployed
    }
  }

  function requireUnlocked(actionFn) {
    if (cState.unlocked && cState.csrfToken) {
      actionFn();
      return;
    }
    cState.unlockPromptOpen = true;
    cState.unlockPendingAction = actionFn;
    cState.unlockError = "";
    cState.drawerOpen = true;
    requestDrawerScroll({
      type: "top",
      focusSelector: cState.unlockAuthorDraft ? "#comments-unlock-passcode" : "#comments-unlock-name"
    });
    renderDrawer();
    host.onHeaderRefresh();
  }

  function focusComposerTextarea() {
    requestDrawerScroll({
      type: "top",
      focusSelector: "#comments-composer-textarea"
    });
    schedulePendingDrawerScroll();
  }

  function openCommentComposer(anchor) {
    if (isGitHubPagesOrigin()) {
      navigateToCommentsHost();
      return;
    }
    const open = () => {
      const duplicates = findDuplicateOpenThreads(anchor, cState.threads);
      const duplicateThread = duplicates[0] ?? null;
      const dupHint = duplicateThread
        ? `Open comment #${duplicateThread.id} already pins this target — reply on #${duplicateThread.id} instead or post a new thread.`
        : "";

      if (cState.composer && cState.composer.text.trim()) {
        cState.composer.anchor = anchor;
        cState.composer.duplicateThreadId = duplicateThread?.id ?? null;
        cState.composer.hint = dupHint || `Moved pin target to ${anchor.snapshot || "General"}.`;
      } else {
        cState.composer = {
          anchor,
          text: "",
          hint: dupHint,
          duplicateThreadId: duplicateThread?.id ?? null,
          submitting: false
        };
      }
      cState.drawerOpen = true;
      renderDrawer();
      host.onHeaderRefresh();
      host.refreshFeedbackPins?.();
      focusComposerTextarea();
    };
    requireUnlocked(open);
  }

  function cancelComposer() {
    if (!cState.composer) return;
    cState.composer = null;
    renderDrawer();
    host.refreshFeedbackPins?.();
  }

  async function submitNewThread() {
    if (!cState.composer || cState.composer.submitting) return;
    const body = cState.composer.text.trim();
    if (!body) {
      cState.composer.hint = "Enter a comment before posting.";
      renderDrawer();
      focusComposerTextarea();
      return;
    }

    const anchor = cState.composer.anchor;
    cState.composer.submitting = true;
    cState.composer.hint = "";
    renderDrawer();
    try {
      const data = await apiFetch("/api/comments/threads", {
        method: "POST",
        body: {
          view: anchor.view,
          targetType: anchor.targetType,
          targetId: anchor.targetId ?? null,
          fallbackDeviceId: anchor.fallbackDeviceId ?? null,
          zoneId: anchor.zoneId ?? null,
          x: anchor.x ?? null,
          y: anchor.y ?? null,
          snapshot: anchor.snapshot || anchor.targetLabel || "General",
          body,
          commitSha: currentBuildCommit(),
          configHash: currentConfigHash()
        }
      });
      if (data.thread) {
        cState.threads.push(data.thread);
        cState.activeThreadId = data.thread.id;
        cState.filter = cState.filter === "resolved" ? "open" : cState.filter;
        setUrlThreadParam(data.thread.id);
        requestDrawerScroll({ type: "thread", threadId: data.thread.id, align: "top", pulse: true });
      }
      cState.composer = null;
      cState.commentMode = false;
      cState.notice = `Posted comment #${data.thread?.id ?? ""}.`;
      host.onFeedbackChanged();
    } catch (err) {
      if (cState.composer) {
        cState.composer.submitting = false;
        cState.composer.hint = err?.message || "Could not post comment.";
      }
      if (err?.status === 401) {
        cState.unlockPromptOpen = true;
      }
      renderDrawer();
    }
  }

  async function submitReply(threadId) {
    const body = (cState.replyDrafts[threadId] ?? "").trim();
    if (!body || cState.replySubmittingId === threadId) return;
    cState.replySubmittingId = threadId;
    renderDrawer();
    try {
      const data = await apiFetch(`/api/comments/threads/${threadId}/replies`, {
        method: "POST",
        body: { body }
      });
      const target = cState.threads.find((t) => t.id === threadId);
      if (target && data.reply) {
        target.replies = [...(target.replies ?? []), data.reply];
      }
      delete cState.replyDrafts[threadId];
      cState.replySubmittingId = null;
      requestDrawerScroll({ type: "thread", threadId, align: "ensure", pulse: false });
      renderDrawer();
    } catch (err) {
      cState.replySubmittingId = null;
      cState.threadsError = err?.message || "Could not post reply.";
      if (err?.status === 401) cState.unlockPromptOpen = true;
      renderDrawer();
    }
  }

  async function updateThread(threadId, patch) {
    try {
      const data = await apiFetch(`/api/comments/threads/${threadId}`, {
        method: "PATCH",
        body: patch
      });
      if (data.thread) {
        const idx = cState.threads.findIndex((t) => t.id === threadId);
        if (idx >= 0) cState.threads[idx] = data.thread;
      }
      cState.editingThreadId = null;
      cState.editingThreadText = "";
      if (patch.status === "resolved") {
        cState.notice = `Resolved comment #${threadId}.`;
      } else if (patch.status === "open") {
        cState.notice = `Reopened comment #${threadId}.`;
      } else if (patch.body !== undefined) {
        cState.notice = `Updated comment #${threadId}.`;
        requestDrawerScroll({ type: "thread", threadId, align: "ensure", pulse: false });
      }
      host.onFeedbackChanged();
    } catch (err) {
      cState.threadsError = err?.message || "Could not update comment.";
      if (err?.status === 401) cState.unlockPromptOpen = true;
      renderDrawer();
    }
  }

  async function deleteThread(threadId) {
    try {
      await apiFetch(`/api/comments/threads/${threadId}`, { method: "DELETE" });
      cState.threads = cState.threads.filter((t) => t.id !== threadId);
      if (cState.activeThreadId === threadId) {
        cState.activeThreadId = null;
        setUrlThreadParam(null);
      }
      cState.confirmDeleteThreadId = null;
      host.onFeedbackChanged();
    } catch (err) {
      cState.threadsError = err?.message || "Could not delete comment.";
      if (err?.status === 401) cState.unlockPromptOpen = true;
      renderDrawer();
    }
  }

  async function deleteReply(threadId, replyId) {
    try {
      await apiFetch(`/api/comments/replies/${replyId}`, { method: "DELETE" });
      const thread = cState.threads.find((t) => t.id === threadId);
      if (thread) {
        thread.replies = (thread.replies ?? []).filter((r) => r.id !== replyId);
      }
      cState.confirmDeleteReplyId = null;
      renderDrawer();
    } catch (err) {
      cState.threadsError = err?.message || "Could not delete reply.";
      if (err?.status === 401) cState.unlockPromptOpen = true;
      renderDrawer();
    }
  }

  async function enterHistoricalCommit(commitSha, sourceLabel) {
    if (!isValidCommitSha(commitSha)) return;
    cState.historicalLoading = true;
    cState.historicalError = "";
    renderDrawer();
    try {
      const urls = buildRawHistoricalConfigUrls(commitSha);
      const [setupRes, logicalRes, physicalRes] = await Promise.all([
        fetch(urls.setup),
        fetch(urls.logicalLayout),
        fetch(urls.physicalLayout)
      ]);
      if (!setupRes.ok || !logicalRes.ok || !physicalRes.ok) {
        throw new Error(`Could not fetch snapshot for commit ${urls.sha}.`);
      }
      const [histSetup, histLogical, histPhysical] = await Promise.all([
        setupRes.json(),
        logicalRes.json(),
        physicalRes.json()
      ]);
      const ok = host.enterHistoricalSnapshot({
        sha: urls.sha,
        sourceLabel,
        setup: histSetup,
        logicalLayout: histLogical,
        physicalLayout: histPhysical
      });
      if (!ok) {
        throw new Error(`Snapshot ${urls.sha} failed validation.`);
      }
    } catch (err) {
      cState.historicalError = err?.message || "Could not load historical map snapshot.";
    } finally {
      cState.historicalLoading = false;
      renderDrawer();
    }
  }

  function navigateToCommentsHost(threadId = null) {
    const dest = buildCommentsHostUrl(configuredCommentsHost, {
      threadId,
      page: host.getCurrentPage?.(),
      openComments: true
    });
    if (dest) {
      window.location.assign(dest);
      return;
    }
    // Not yet configured — open informational pane cleanly instead of failing silently
    cState.drawerOpen = true;
    renderDrawer();
    host.onHeaderRefresh();
  }

  function closeCommentsView() {
    if (cState.composer?.text?.trim()) {
      showNotice("You have an unsaved comment — post or cancel it before leaving comments mode.");
      return;
    }
    if (isCommentsWorkerOrigin()) {
      window.location.assign(buildGitHubPagesReturnUrl(configuredPagesUrl, { page: host.getCurrentPage?.() }));
      return;
    }
    cState.drawerOpen = false;
    cState.commentMode = false;
    cState.composer = null;
    cState.unlockPromptOpen = false;
    setUrlThreadParam(null);
    host.onFeedbackChanged();
  }

  function renderHeaderButton(container) {
    if (!container) return;
    container.replaceChildren();

    const btn = el("button", "feedback-header-btn");
    btn.type = "button";
    btn.id = "toggle-feedback-drawer";

    const openCount = isGitHubPagesOrigin()
      ? (cState.remoteOpenCount ?? 0)
      : cState.threads.filter((t) => t.status === "open").length;
    const isActive = isCommentsWorkerOrigin() || cState.drawerOpen || cState.commentMode;
    if (isActive) btn.classList.add("active");

    btn.title = isGitHubPagesOrigin()
      ? "Open live comments view"
      : isCommentsWorkerOrigin()
        ? "Close comments and return to GitHub Pages"
        : cState.drawerOpen
          ? "Close comments and return to clean view"
          : "Open comments view";

    const icon = el("span", "feedback-btn-icon", "💬");
    icon.setAttribute("aria-hidden", "true");
    btn.append(icon, el("span", "", isGitHubPagesOrigin() ? "Comments ↗" : "Comments"));
    if (openCount > 0) {
      btn.append(el("span", "feedback-count-badge", String(openCount)));
    }

    btn.addEventListener("click", () => {
      if (isGitHubPagesOrigin()) {
        navigateToCommentsHost();
        return;
      }
      if (isCommentsWorkerOrigin() || cState.drawerOpen) {
        closeCommentsView();
        return;
      }
      cState.drawerOpen = true;
      if (!cState.threadsLoaded && !cState.threadsLoading) {
        void loadThreads();
      } else {
        host.onFeedbackChanged();
      }
    });

    container.append(btn);
  }

  function renderTopBanners(container) {
    if (!container) return;
    container.replaceChildren();
    const hist = host.getHistoricalSnapshot();
    if (hist) {
      const bar = el("div", "feedback-top-banner historical-banner");
      const msg = el("span", "", `Viewing historical snapshot ${hist.sha}${hist.sourceLabel ? ` (${hist.sourceLabel})` : ""} · Read-only preview`);
      const backBtn = el("button", "secondary-button", "Return to current");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => host.exitHistoricalSnapshot());
      bar.append(msg, backBtn);
      container.append(bar);
    }
    if (cState.commentMode) {
      const bar = el("div", "feedback-top-banner comment-mode-banner");
      const msg = el(
        "span",
        "",
        "💬 Comment mode · Click any device, wire, zone, or floor spot to pin · Drag to pan & scroll to zoom"
      );
      const actions = el("div", "feedback-banner-actions");
      const generalBtn = el("button", "secondary-button", "＋ General comment");
      generalBtn.type = "button";
      generalBtn.addEventListener("click", () => openCommentComposer({
        view: "general",
        targetType: "general",
        targetId: "site",
        snapshot: "General feedback"
      }));
      const exitBtn = el("button", "text-button", "Done (Esc)");
      exitBtn.type = "button";
      exitBtn.addEventListener("click", () => {
        cState.commentMode = false;
        syncBodyClasses();
        host.onFeedbackChanged();
      });
      actions.append(generalBtn, exitBtn);
      bar.append(msg, actions);
      container.append(bar);
    }
  }

  function buildUnlockCard() {
    const form = el("form", "feedback-composer-card comments-unlock-card");
    form.setAttribute("aria-label", "Unlock posting with team passcode");

    form.append(
      el("strong", "", "Unlock posting (CCIC-SV team passcode)"),
      el("p", "feedback-composer-pan-hint", "Viewing comments is always open. Enter your name and the shared church passcode once to post, reply, or resolve.")
    );

    const nameInput = el("input");
    nameInput.id = "comments-unlock-name";
    nameInput.type = "text";
    nameInput.required = true;
    nameInput.maxLength = 60;
    nameInput.autocomplete = "name";
    nameInput.placeholder = "Your name (e.g. Danny, Enoch, Sunny)";
    nameInput.value = cState.unlockAuthorDraft;
    nameInput.addEventListener("input", () => {
      cState.unlockAuthorDraft = nameInput.value;
    });

    const passInput = el("input");
    passInput.id = "comments-unlock-passcode";
    passInput.type = "password";
    passInput.required = true;
    passInput.maxLength = 128;
    passInput.autocomplete = "current-password";
    passInput.placeholder = "CCIC-SV team passcode";

    form.append(nameInput, passInput);

    if (cState.unlockError) {
      form.append(el("div", "form-error", cState.unlockError));
    }

    const actions = el("div", "feedback-composer-actions");
    const submitBtn = el("button", "primary-button", cState.unlockSubmitting ? "Verifying…" : "Unlock posting");
    submitBtn.type = "submit";
    submitBtn.disabled = cState.unlockSubmitting;
    const cancelBtn = el("button", "secondary-button", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => {
      cState.unlockPromptOpen = false;
      cState.unlockPendingAction = null;
      cState.unlockError = "";
      if (cState.activeThreadId) {
        requestDrawerScroll({ type: "thread", threadId: cState.activeThreadId, align: "ensure", pulse: false });
      }
      renderDrawer();
    });
    actions.append(submitBtn, cancelBtn);
    form.append(actions);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (cState.unlockSubmitting) return;
      cState.unlockSubmitting = true;
      cState.unlockError = "";
      renderDrawer();
      try {
        const data = await apiFetch("/api/comments/auth/unlock", {
          method: "POST",
          body: {
            authorName: nameInput.value.trim(),
            passcode: passInput.value
          }
        });
        cState.unlocked = Boolean(data.unlocked);
        cState.authorName = data.authorName || nameInput.value.trim();
        cState.csrfToken = data.csrfToken || null;
        cState.unlockPromptOpen = false;
        cState.unlockError = "";
        cState.unlockSubmitting = false;
        cState.notice = `Posting unlocked as ${cState.authorName}.`;
        const pending = cState.unlockPendingAction;
        cState.unlockPendingAction = null;
        if (pending) {
          pending();
        } else {
          if (cState.activeThreadId) {
            requestDrawerScroll({ type: "thread", threadId: cState.activeThreadId, align: "ensure", pulse: false });
          }
          renderDrawer();
        }
      } catch (err) {
        cState.unlockSubmitting = false;
        cState.unlockError = err?.message || "Could not verify passcode.";
        renderDrawer();
      }
    });

    return form;
  }

  function buildNewCommentComposer() {
    const { anchor, text, hint, duplicateThreadId, submitting } = cState.composer;
    const form = el("form", "feedback-composer-card");
    form.setAttribute("aria-label", "Post new pinned comment");

    const head = el("div", "feedback-composer-head");
    head.append(
      el("strong", "", `New comment as ${cState.authorName || "team member"}`),
      el("span", "feedback-composer-pan-hint", "Map stays live — drag to pan, scroll to zoom")
    );

    const targetChip = el("div", "feedback-target-chip");
    targetChip.append(
      el("span", `feedback-view-tag view-${anchor.view}`, anchor.view.toUpperCase()),
      el("strong", "feedback-item-target", anchor.snapshot || anchor.targetLabel || "General")
    );

    const textarea = el("textarea", "feedback-composer-textarea");
    textarea.id = "comments-composer-textarea";
    textarea.rows = cState.drawerExpanded ? 6 : 4;
    textarea.required = true;
    textarea.maxLength = 1500;
    textarea.placeholder = "Describe the correction, question, or wiring detail… (Cmd/Ctrl + Enter to post)";
    textarea.value = text;
    textarea.addEventListener("input", () => {
      if (!cState.composer) return;
      cState.composer.text = textarea.value;
      autoSizeTextarea(textarea);
    });
    textarea.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void submitNewThread();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelComposer();
      }
    });

    form.append(head, targetChip, textarea);

    if (hint) {
      const hintRow = el("div", "comments-dup-hint");
      hintRow.append(el("span", "", hint));
      if (duplicateThreadId) {
        const jumpBtn = el("button", "text-button", `Reply on #${duplicateThreadId} instead →`);
        jumpBtn.type = "button";
        jumpBtn.addEventListener("click", () => {
          cState.composer = null;
          cState.commentMode = false;
          cState.activeThreadId = duplicateThreadId;
          if (cState.filter === "resolved") cState.filter = "open";
          setUrlThreadParam(duplicateThreadId);
          requestDrawerScroll({ type: "thread", threadId: duplicateThreadId, align: "top", pulse: true });
          const targetThread = cState.threads.find((t) => t.id === duplicateThreadId);
          if (targetThread) {
            const resolved = resolveCommentAnchor(targetThread, host.getResolutionContext());
            if (resolved.resolved && resolved.view !== "general") {
              host.focusResolvedFeedback(targetThread, resolved);
              return;
            }
          }
          host.onFeedbackChanged();
        });
        hintRow.append(jumpBtn);
      }
      form.append(hintRow);
    }

    const actions = el("div", "feedback-composer-actions");
    const postBtn = el("button", "primary-button", submitting ? "Posting…" : "Post comment");
    postBtn.type = "submit";
    postBtn.disabled = submitting;
    const cancelBtn = el("button", "secondary-button", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.disabled = submitting;
    cancelBtn.addEventListener("click", cancelComposer);
    actions.append(postBtn, cancelBtn);
    form.append(actions);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void submitNewThread();
    });

    return form;
  }

  function buildThreadCard(thread, resolution) {
    const isResolved = thread.status === "resolved";
    const isActive = cState.activeThreadId === thread.id;
    const isEditing = cState.editingThreadId === thread.id;
    const replyCount = (thread.replies ?? []).length;

    const card = el(
      "div",
      `feedback-item-card ${isResolved ? "is-resolved" : ""} ${!resolution.resolved ? "is-outdated" : ""} ${isActive ? "is-focused" : ""}`
    );
    card.dataset.threadCardId = String(thread.id);

    const head = el("div", "feedback-item-head");
    const numPill = el(
      "span",
      `feedback-num-pill ${isResolved ? "resolved" : !resolution.resolved ? "outdated" : "is-issue"}`,
      isResolved ? "✓" : String(thread.id)
    );
    const viewTag = el("span", `feedback-view-tag view-${thread.view}`, thread.view);
    const title = el(
      "strong",
      "feedback-item-target",
      resolution.resolved ? (resolution.label || thread.snapshot) : (thread.snapshot || thread.targetId || "Unmatched target")
    );
    head.append(numPill, viewTag, title);
    card.append(head);

    const meta = el(
      "p",
      "comments-thread-meta",
      `${thread.author} · ${formatShortDate(thread.createdAt)}${replyCount ? ` · ${replyCount} repl${replyCount === 1 ? "y" : "ies"}` : ""}${isResolved && thread.resolvedBy ? ` · Resolved by ${thread.resolvedBy}` : ""}`
    );
    card.append(meta);

    if (isEditing) {
      const editForm = el("form", "comments-inline-edit-form");
      const ta = el("textarea", "feedback-composer-textarea");
      ta.rows = 3;
      ta.maxLength = 1500;
      ta.required = true;
      ta.value = cState.editingThreadText;
      ta.addEventListener("input", () => {
        cState.editingThreadText = ta.value;
      });
      const editActions = el("div", "feedback-composer-actions");
      const saveBtn = el("button", "primary-button", "Save edit");
      saveBtn.type = "submit";
      const cancelBtn = el("button", "secondary-button", "Cancel");
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        cState.editingThreadId = null;
        cState.editingThreadText = "";
        renderDrawer();
      });
      editActions.append(saveBtn, cancelBtn);
      editForm.append(ta, editActions);
      editForm.addEventListener("click", (e) => e.stopPropagation());
      editForm.addEventListener("submit", (e) => {
        e.preventDefault();
        void updateThread(thread.id, { body: cState.editingThreadText });
      });
      card.append(editForm);
    } else {
      card.append(el("p", "feedback-item-text", thread.body));
    }

    if (resolution.reason) {
      card.append(el("p", "feedback-item-reason", resolution.reason));
    }

    // Drift notice for older commit SHA when active
    const liveSha = currentBuildCommit();
    if (isActive && thread.commitSha && isValidCommitSha(thread.commitSha) && thread.commitSha !== liveSha && !host.getHistoricalSnapshot()) {
      const drift = el("div", "feedback-drift-banner");
      drift.append(el("span", "", `Posted on earlier map version (${thread.commitSha}).`));
      const histBtn = el("button", "secondary-button", cState.historicalLoading ? "Loading…" : `View map as filed (${thread.commitSha})`);
      histBtn.type = "button";
      histBtn.disabled = cState.historicalLoading;
      histBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void enterHistoricalCommit(thread.commitSha, `Comment #${thread.id}`);
      });
      drift.append(histBtn);
      card.append(drift);
    }

    // Action bar
    const rowActions = el("div", "feedback-item-actions");
    if (resolution.resolved && resolution.view !== "general") {
      const focusBtn = el("button", "text-button", "Show on map");
      focusBtn.type = "button";
      focusBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        selectThreadFromDrawer(thread, resolution, { refocusMap: true });
      });
      rowActions.append(focusBtn);
    }

    const linkBtn = el("button", "text-button", "Copy link");
    linkBtn.type = "button";
    linkBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const shareUrl = buildCommentsHostUrl(window.location.origin + window.location.pathname, { threadId: thread.id });
      if (shareUrl) {
        await copyTextSafe(shareUrl);
        showNotice(`Copied direct link to comment #${thread.id}.`);
      }
    });
    rowActions.append(linkBtn);

    const resolveBtn = el("button", "text-button", isResolved ? "Reopen" : "Resolve");
    resolveBtn.type = "button";
    resolveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      requireUnlocked(() => {
        void updateThread(thread.id, { status: isResolved ? "open" : "resolved" });
      });
    });
    rowActions.append(resolveBtn);

    if (isActive && !isEditing) {
      const editBtn = el("button", "text-button", "Edit");
      editBtn.type = "button";
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        requireUnlocked(() => {
          cState.activeThreadId = thread.id;
          cState.editingThreadId = thread.id;
          cState.editingThreadText = thread.body;
          requestDrawerScroll({
            type: "thread",
            threadId: thread.id,
            align: "ensure",
            pulse: false,
            focusSelector: ".comments-inline-edit-form textarea"
          });
          renderDrawer();
        });
      });
      rowActions.append(editBtn);

      if (cState.confirmDeleteThreadId === thread.id) {
        const confirmDel = el("button", "text-button danger-text", "Confirm delete");
        confirmDel.type = "button";
        confirmDel.addEventListener("click", (e) => {
          e.stopPropagation();
          requireUnlocked(() => void deleteThread(thread.id));
        });
        const cancelDel = el("button", "text-button", "Cancel");
        cancelDel.type = "button";
        cancelDel.addEventListener("click", (e) => {
          e.stopPropagation();
          cState.confirmDeleteThreadId = null;
          renderDrawer();
        });
        rowActions.append(confirmDel, cancelDel);
      } else {
        const delBtn = el("button", "text-button danger-text", "Delete");
        delBtn.type = "button";
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          requireUnlocked(() => {
            cState.confirmDeleteThreadId = thread.id;
            renderDrawer();
          });
        });
        rowActions.append(delBtn);
      }
    }
    card.append(rowActions);

    // Expanded thread view: replies + inline reply box
    if (isActive) {
      const repliesBox = el("div", "comments-replies-box");
      repliesBox.addEventListener("click", (e) => e.stopPropagation());

      for (const reply of thread.replies ?? []) {
        const rItem = el("div", "comments-reply-item");
        const rHead = el("div", "comments-reply-head");
        rHead.append(
          el("strong", "", reply.author),
          el("small", "", formatShortDate(reply.createdAt))
        );
        if (cState.unlocked) {
          if (cState.confirmDeleteReplyId === reply.id) {
            const cDel = el("button", "text-button danger-text", "Confirm");
            cDel.type = "button";
            cDel.addEventListener("click", () => void deleteReply(thread.id, reply.id));
            const kDel = el("button", "text-button", "Cancel");
            kDel.type = "button";
            kDel.addEventListener("click", () => {
              cState.confirmDeleteReplyId = null;
              renderDrawer();
            });
            rHead.append(cDel, kDel);
          } else {
            const rDel = el("button", "text-button danger-text", "×");
            rDel.type = "button";
            rDel.title = "Delete reply";
            rDel.addEventListener("click", () => {
              cState.confirmDeleteReplyId = reply.id;
              renderDrawer();
            });
            rHead.append(rDel);
          }
        }
        rItem.append(rHead, el("p", "feedback-item-text", reply.body));
        repliesBox.append(rItem);
      }

      if (cState.unlocked) {
        const replyForm = el("form", "comments-reply-form");
        const rInput = el("textarea");
        rInput.rows = 2;
        rInput.maxLength = 1500;
        rInput.placeholder = `Reply as ${cState.authorName || "team"}…`;
        rInput.value = cState.replyDrafts[thread.id] ?? "";
        rInput.addEventListener("input", () => {
          cState.replyDrafts[thread.id] = rInput.value;
        });
        rInput.addEventListener("keydown", (event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            void submitReply(thread.id);
          }
        });
        const rBtn = el("button", "primary-button", cState.replySubmittingId === thread.id ? "Posting…" : "Reply");
        rBtn.type = "submit";
        rBtn.disabled = cState.replySubmittingId === thread.id;
        replyForm.append(rInput, rBtn);
        replyForm.addEventListener("submit", (e) => {
          e.preventDefault();
          void submitReply(thread.id);
        });
        repliesBox.append(replyForm);
      } else {
        const unlockReplyBtn = el("button", "secondary-button comments-unlock-inline-btn", "🔒 Unlock with passcode to reply");
        unlockReplyBtn.type = "button";
        unlockReplyBtn.addEventListener("click", () => {
          requireUnlocked(() => {
            cState.activeThreadId = thread.id;
            requestDrawerScroll({
              type: "thread",
              threadId: thread.id,
              align: "ensure",
              pulse: false,
              focusSelector: ".comments-reply-form textarea"
            });
            renderDrawer();
          });
        });
        repliesBox.append(unlockReplyBtn);
      }
      card.append(repliesBox);
    }

    card.addEventListener("click", () => {
      if (window.getSelection?.()?.toString()) return;
      selectThreadFromDrawer(thread, resolution, { refocusMap: true });
    });

    return card;
  }

  function renderDrawer() {
    syncBodyClasses();
    let drawer = document.getElementById("feedback-drawer");
    if (!cState.drawerOpen) {
      drawer?.remove();
      return;
    }
    if (!drawer) {
      drawer = el("aside", "feedback-drawer");
      drawer.id = "feedback-drawer";
      drawer.setAttribute("aria-label", "Collaborative map comments");
      document.body.append(drawer);
    }
    const prevScrollTop = drawer.querySelector(".feedback-drawer-body")?.scrollTop ?? 0;
    drawer.classList.toggle("is-expanded", cState.drawerExpanded);
    drawer.replaceChildren();

    // Header
    const header = el("div", "feedback-drawer-header");
    const titleWrap = el("div");
    titleWrap.append(
      el("p", "eyebrow", "CCIC-SV MAP COMMENTS"),
      el("h2", "", "Live Pin Threads")
    );
    const headerControls = el("div", "feedback-drawer-header-controls");
    const expandBtn = el(
      "button",
      "secondary-button feedback-expand-btn",
      cState.drawerExpanded ? "→ Narrow" : "↔ Expand"
    );
    expandBtn.type = "button";
    expandBtn.setAttribute("aria-pressed", String(cState.drawerExpanded));
    expandBtn.addEventListener("click", () => {
      cState.drawerExpanded = !cState.drawerExpanded;
      saveDrawerWidthPref();
      renderDrawer();
      if (cState.composer) focusComposerTextarea();
    });
    const closeBtn = el("button", "modal-close", "×");
    closeBtn.type = "button";
    closeBtn.title = isCommentsWorkerOrigin() ? "Close comments and return to GitHub Pages" : "Close comments";
    closeBtn.setAttribute("aria-label", closeBtn.title);
    closeBtn.addEventListener("click", closeCommentsView);
    headerControls.append(expandBtn, closeBtn);
    header.append(titleWrap, headerControls);

    const body = el("div", "feedback-drawer-body");

    // Fallback notice if clicked on GitHub Pages before VITE_COMMENTS_HOST_URL is configured
    if (isGitHubPagesOrigin()) {
      const info = el("div", "feedback-empty");
      info.append(
        el("strong", "", "Comments host not connected yet"),
        el("p", "", "Deploy audio-video/worker to Cloudflare Workers + D1 and set the VITE_COMMENTS_HOST_URL GitHub repository variable so clicking Comments opens the live Cloudflare comment host automatically.")
      );
      body.append(info);
      drawer.append(header, body);
      return;
    }

    // Auth status bar (Viewing open to all; Posting unlocked with team passcode)
    const authBar = el("div", `comments-auth-bar ${cState.unlocked ? "is-unlocked" : ""}`);
    if (cState.unlocked) {
      authBar.append(el("span", "", `Posting unlocked · ${cState.authorName}`));
      const lockBtn = el("button", "text-button", "Lock");
      lockBtn.type = "button";
      lockBtn.addEventListener("click", async () => {
        try {
          await apiFetch("/api/comments/auth/logout", { method: "POST" });
        } catch {}
        cState.unlocked = false;
        cState.authorName = null;
        cState.csrfToken = null;
        cState.commentMode = false;
        cState.composer = null;
        cState.editingThreadId = null;
        host.onFeedbackChanged();
      });
      authBar.append(lockBtn);
    } else {
      authBar.append(el("span", "", "View mode (no passcode needed)"));
      const unlockBtn = el("button", "text-button", "Unlock to post");
      unlockBtn.type = "button";
      unlockBtn.addEventListener("click", () => {
        cState.unlockPromptOpen = !cState.unlockPromptOpen;
        cState.unlockPendingAction = null;
        cState.unlockError = "";
        if (cState.unlockPromptOpen) {
          requestDrawerScroll({
            type: "top",
            focusSelector: cState.unlockAuthorDraft ? "#comments-unlock-passcode" : "#comments-unlock-name"
          });
        }
        renderDrawer();
      });
      authBar.append(unlockBtn);
    }
    body.append(authBar);

    let stickyNotice = null;
    if (cState.notice) {
      stickyNotice = el("div", "feedback-notice feedback-sticky-notice");
      stickyNotice.append(el("span", "", cState.notice));
      const dismiss = el("button", "text-button", "×");
      dismiss.type = "button";
      dismiss.setAttribute("aria-label", "Dismiss notice");
      dismiss.addEventListener("click", () => {
        cState.notice = "";
        renderDrawer();
      });
      stickyNotice.append(dismiss);
    }

    if (cState.threadsError) {
      body.append(el("div", "form-error", cState.threadsError));
    }
    if (cState.historicalError) {
      body.append(el("div", "form-error", cState.historicalError));
    }

    // Inline Unlock card when triggered
    if (cState.unlockPromptOpen && !cState.unlocked) {
      body.append(buildUnlockCard());
    }

    // Action row: Add comment / General comment / Refresh
    const actionRow = el("div", "feedback-mode-row");
    const pinBtn = el(
      "button",
      `primary-button ${cState.commentMode ? "active-comment-btn" : ""}`,
      cState.commentMode ? "✓ Click map to pin" : "💬 Add comment"
    );
    pinBtn.type = "button";
    pinBtn.addEventListener("click", () => {
      if (cState.commentMode) {
        cState.commentMode = false;
        syncBodyClasses();
        host.onFeedbackChanged();
        return;
      }
      requireUnlocked(() => {
        cState.commentMode = true;
        syncBodyClasses();
        host.onFeedbackChanged();
      });
    });
    const generalBtn = el("button", "secondary-button", "＋ General");
    generalBtn.type = "button";
    generalBtn.addEventListener("click", () => openCommentComposer({
      view: "general",
      targetType: "general",
      targetId: "site",
      snapshot: "General feedback"
    }));
    actionRow.append(pinBtn, generalBtn);
    body.append(actionRow);

    // Inline Composer when pinning a new comment
    if (cState.composer) {
      body.append(buildNewCommentComposer());
    }

    // Filter tabs (Open / Resolved / All) + Refresh
    const openCount = cState.threads.filter((t) => t.status === "open").length;
    const resolvedCount = cState.threads.filter((t) => t.status === "resolved").length;
    const filterRow = el("div", "comments-filter-row");
    const pills = el("div", "comments-filter-pills");
    for (const [id, label] of [
      ["open", `Open (${openCount})`],
      ["resolved", `Resolved (${resolvedCount})`],
      ["all", `All (${cState.threads.length})`]
    ]) {
      const fBtn = el("button", `comments-filter-pill ${cState.filter === id ? "active" : ""}`, label);
      fBtn.type = "button";
      fBtn.addEventListener("click", () => {
        cState.filter = id;
        requestDrawerScroll({ type: "top" });
        host.onFeedbackChanged();
      });
      pills.append(fBtn);
    }
    const refreshBtn = el("button", "text-button", cState.threadsLoading ? "Loading…" : "↻ Refresh");
    refreshBtn.type = "button";
    refreshBtn.disabled = cState.threadsLoading;
    refreshBtn.addEventListener("click", () => void loadThreads());
    filterRow.append(pills, refreshBtn);
    body.append(filterRow);

    // Threads list
    const resolvedEntries = resolveVisibleThreads();
    const matched = resolvedEntries.filter((e) => e.resolved.resolved);
    const outdated = resolvedEntries.filter((e) => !e.resolved.resolved);

    if (cState.threadsLoading && !cState.threadsLoaded) {
      body.append(el("p", "muted-copy", "Loading map comments…"));
    } else if (!resolvedEntries.length) {
      const empty = el("div", "feedback-empty");
      empty.append(
        el("strong", "", cState.filter === "resolved" ? "No resolved comments yet" : "No open comments yet"),
        el("p", "", "Click “Add comment”, then click any device, wire, zone, or Physical floor spot to pin a note. Map pan and zoom stay active while typing.")
      );
      body.append(empty);
    } else {
      const list = el("div", "feedback-list");
      for (const { thread, resolved } of matched) {
        list.append(buildThreadCard(thread, resolved));
      }
      body.append(list);

      if (outdated.length) {
        const outSec = el("div", "feedback-outdated-section");
        outSec.append(el("h3", "feedback-subheading", `Outdated / Unmatched (${outdated.length})`));
        const outList = el("div", "feedback-list");
        for (const { thread, resolved } of outdated) {
          outList.append(buildThreadCard(thread, resolved));
        }
        outSec.append(outList);
        body.append(outSec);
      }
    }

    // Footer: Copy checklist + Return to GitHub Pages link (when on Cloudflare Worker)
    const footer = el("div", "feedback-drawer-footer");
    const copyChecklistBtn = el("button", "secondary-button", "Copy open checklist");
    copyChecklistBtn.type = "button";
    copyChecklistBtn.disabled = openCount === 0;
    copyChecklistBtn.addEventListener("click", async () => {
      const md = formatOpenThreadsChecklist(cState.threads, window.location.origin + window.location.pathname);
      await copyTextSafe(md);
      showNotice(`Copied ${openCount} open comment${openCount === 1 ? "" : "s"} as Markdown checklist.`);
    });
    footer.append(copyChecklistBtn);

    if (isCommentsWorkerOrigin()) {
      const backPages = el("a", "text-link", "← Return to GitHub Pages");
      backPages.href = buildGitHubPagesReturnUrl(configuredPagesUrl, { page: host.getCurrentPage?.() });
      footer.append(backPages);
    }

    if (stickyNotice) {
      drawer.append(header, stickyNotice, body, footer);
    } else {
      drawer.append(header, body, footer);
    }

    // Add bottom breathing room only when the list overflows so even the final card can scroll right to the top
    if (resolvedEntries.length > 0 && body.scrollHeight > body.clientHeight + 2) {
      const cards = body.querySelectorAll(".feedback-item-card");
      const lastCard = cards[cards.length - 1];
      if (lastCard) {
        const tailHeight = Math.max(0, Math.round(body.clientHeight - lastCard.offsetHeight - 20));
        if (tailHeight > 0) {
          const tail = el("div", "feedback-scroll-tail");
          tail.setAttribute("aria-hidden", "true");
          tail.style.height = `${tailHeight}px`;
          body.append(tail);
        }
      }
    }

    body.scrollTop = prevScrollTop;
    schedulePendingDrawerScroll();
  }

  function appendPinsToSvg(viewport, view, visibility = null) {
    if (!viewport || isGitHubPagesOrigin()) return;
    viewport.querySelector(".feedback-pin-layer")?.remove();
    if (!cState.drawerOpen && !cState.commentMode) return;

    const ctx = host.getResolutionContext();
    const entries = resolveVisibleThreads()
      .filter((entry) => {
        if (!entry.resolved.resolved || entry.resolved.view !== view || !entry.resolved.point) return false;
        if (!visibility) return true;
        if (view === "logical") {
          if (entry.thread.targetType === "connection") {
            return !visibility.connectionIds || visibility.connectionIds.has(entry.resolved.connectionId);
          }
          if (entry.resolved.deviceId && visibility.entityIds) {
            return visibility.entityIds.has(entry.resolved.deviceId);
          }
        } else if (view === "physical") {
          if (
            (entry.thread.targetType === "placement" || entry.thread.targetType === "device") &&
            entry.resolved.deviceId &&
            visibility.deviceIds
          ) {
            return visibility.deviceIds.has(entry.resolved.deviceId);
          }
        }
        return true;
      })
      .map((entry) => ({ kind: "thread", thread: entry.thread, resolved: entry.resolved }));

    if (cState.composer) {
      const pendingResolved = resolveCommentAnchor(cState.composer.anchor, ctx);
      if (pendingResolved.resolved && pendingResolved.view === view && pendingResolved.point) {
        entries.push({
          kind: "pending",
          thread: {
            id: "__pending__",
            status: "open",
            targetType: cState.composer.anchor.targetType,
            targetId: cState.composer.anchor.targetId ?? null,
            snapshot: cState.composer.anchor.snapshot,
            body: cState.composer.text || "Drafting new comment…"
          },
          resolved: pendingResolved
        });
      }
    }

    if (!entries.length) return;

    // Render inactive pins first, focused pin above them, and pending composer pin on top
    entries.sort((a, b) => {
      const rank = (entry) => (entry.kind === "pending" ? 2 : cState.activeThreadId === entry.thread.id ? 1 : 0);
      return rank(a) - rank(b);
    });

    const layer = svgEl("g", { class: "feedback-pin-layer" });
    const slotCounts = new Map();

    for (const { kind, thread, resolved } of entries) {
      const key = `${Math.round(resolved.point.x * 2)}:${Math.round(resolved.point.y * 2)}`;
      const dupIdx = slotCounts.get(key) ?? 0;
      slotCounts.set(key, dupIdx + 1);

      let px;
      let py;
      let radius;
      let fontSize;
      if (view === "physical") {
        const isSpot = thread.targetType === "spot";
        const baseX = resolved.point.x + (isSpot ? 0 : 1.15);
        const baseY = -resolved.point.y + (isSpot ? 0 : -1.15);
        px = baseX + dupIdx * 1.65;
        py = baseY;
        radius = kind === "pending" ? 1.2 : 1.05;
        fontSize = 1.1;
      } else {
        const anchorInfo = ctx.getLogicalPinAnchor?.(thread, resolved);
        if (anchorInfo) {
          px = anchorInfo.x + dupIdx * (anchorInfo.stepX ?? -26);
          py = anchorInfo.y;
        } else {
          const isCard = thread.targetType === "device" || thread.targetType === "software";
          const baseX = resolved.point.x + (isCard ? 112 : 0);
          const baseY = resolved.point.y + (isCard ? -48 : -18);
          px = baseX + dupIdx * (isCard ? -26 : 24);
          py = baseY;
        }
        radius = kind === "pending" ? 13.5 : 12;
        fontSize = 11.5;
      }

      const isResolved = thread.status === "resolved";
      const pinClass = [
        "feedback-pin",
        kind === "pending" ? "is-pending" : isResolved ? "is-resolved" : "is-issue",
        thread.targetType === "spot" ? "is-spot" : "",
        cState.activeThreadId === thread.id || kind === "pending" ? "is-focused" : ""
      ].filter(Boolean).join(" ");

      const displayText = kind === "pending" ? "+" : isResolved ? "✓" : String(thread.id);

      const g = svgEl("g", {
        class: pinClass,
        "data-feedback-pin-id": String(thread.id),
        transform: `translate(${px.toFixed(2)} ${py.toFixed(2)})`,
        role: "button",
        tabindex: "-1",
        "aria-label": kind === "pending" ? "Pending comment pin" : `Comment #${thread.id}: ${thread.body}`
      });

      if ((view === "physical" && thread.targetType === "spot") || kind === "pending") {
        g.append(svgEl("circle", {
          class: "feedback-spot-ring",
          r: (radius * 1.5).toFixed(2)
        }));
      }
      g.append(svgEl("circle", { class: "feedback-pin-disc", r: radius.toFixed(2) }));
      const label = svgEl("text", {
        class: "feedback-pin-num",
        y: (fontSize * 0.35).toFixed(2),
        "font-size": fontSize.toFixed(2)
      });
      label.textContent = displayText;
      g.append(label);

      const titleNode = svgEl("title");
      titleNode.textContent = kind === "pending"
        ? `New comment (${resolved.label || thread.snapshot})`
        : `#${thread.id} (${thread.author}): ${thread.body}`;
      g.append(titleNode);

      if (kind !== "pending") {
        g.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          event.preventDefault();
          selectThreadFromView(thread, resolved);
        });
      }
      layer.append(g);
    }

    viewport.append(layer);
  }

  function decorateInventoryRows(tbody) {
    if (!tbody || isGitHubPagesOrigin() || (!cState.drawerOpen && !cState.commentMode)) return;
    const { setup } = host.getConfig();
    const hostByAppId = new Map(
      (setup?.softwareEndpoints ?? [])
        .filter((ep) => ep.hostDeviceId)
        .map((ep) => [ep.id, ep.hostDeviceId])
    );
    const entries = resolveVisibleThreads().filter((e) => e.resolved.resolved && e.resolved.deviceId);
    if (!entries.length) return;
    const byDevice = new Map();
    for (const entry of entries) {
      const targetDeviceId = hostByAppId.get(entry.resolved.deviceId) ?? entry.resolved.deviceId;
      if (!byDevice.has(targetDeviceId)) byDevice.set(targetDeviceId, []);
      byDevice.get(targetDeviceId).push(entry);
    }
    for (const row of tbody.querySelectorAll("tr[data-device-row]")) {
      const deviceId = row.dataset.deviceRow;
      const matches = byDevice.get(deviceId);
      if (!matches?.length) continue;
      const cell = row.querySelector(".device-name-cell");
      if (!cell) continue;
      for (const { thread, resolved } of matches) {
        const isResolved = thread.status === "resolved";
        const isActive = cState.activeThreadId === thread.id;
        const pill = el(
          "button",
          `feedback-inline-pin ${isResolved ? "is-resolved" : "is-issue"} ${isActive ? "is-focused" : ""}`,
          isResolved ? `✓ #${thread.id}` : `💬 #${thread.id}`
        );
        pill.type = "button";
        pill.dataset.feedbackInlinePinId = String(thread.id);
        pill.title = `${thread.author}: ${thread.body}`;
        pill.addEventListener("click", (event) => {
          event.stopPropagation();
          selectThreadFromView(thread, resolved);
        });
        cell.append(pill);
      }
    }
  }

  function handleEscape() {
    if (cState.composer) {
      cancelComposer();
      return true;
    }
    if (cState.unlockPromptOpen) {
      cState.unlockPromptOpen = false;
      cState.unlockPendingAction = null;
      renderDrawer();
      return true;
    }
    if (cState.commentMode) {
      cState.commentMode = false;
      syncBodyClasses();
      host.onFeedbackChanged();
      return true;
    }
    return false;
  }

  return {
    isCommentMode: () => cState.commentMode,
    openCommentComposer,
    renderHeaderButton,
    renderTopBanners,
    renderDrawer,
    appendPinsToSvg,
    decorateInventoryRows,
    handleEscape,
    async initOnStartup() {
      const params = new URLSearchParams(window.location.search);
      const threadParam = params.get("thread");
      const openParam = params.get("comments") === "open";

      // On GitHub Pages: stay on GitHub Pages for normal browsing; hand off ONLY when entering comment mode or opening ?thread=<id>
      if (isGitHubPagesOrigin()) {
        if ((threadParam && isValidThreadId(threadParam)) || openParam) {
          if (isSafeHostUrl(configuredCommentsHost)) {
            navigateToCommentsHost(threadParam && isValidThreadId(threadParam) ? threadParam : null);
            return;
          }
        }
        void loadRemoteSummaryBadge();
        return;
      }

      // On Comments Host (Cloudflare Worker or local dev): load session & threads (viewing requires NO passcode!)
      await Promise.all([loadSession(), loadThreads({ silent: true })]);
      if (threadParam && isValidThreadId(threadParam)) {
        const targetId = Number(threadParam);
        const found = cState.threads.find((t) => t.id === targetId);
        cState.drawerOpen = true;
        if (found) {
          cState.activeThreadId = targetId;
          if (found.status === "resolved") cState.filter = "all";
          requestDrawerScroll({ type: "thread", threadId: targetId, align: "top", pulse: true, instant: true });
          const resolved = resolveCommentAnchor(found, host.getResolutionContext());
          if (resolved.resolved && resolved.view !== "general") {
            host.focusResolvedFeedback(found, resolved);
          } else {
            host.onFeedbackChanged();
          }
        } else {
          renderDrawer();
          host.onHeaderRefresh();
        }
        return;
      }
      if (openParam || isCommentsWorkerOrigin()) {
        cState.drawerOpen = true;
        host.onFeedbackChanged();
      }
    }
  };
}
