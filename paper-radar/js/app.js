import {
  clearPersistedVaultKey,
  persistDerivedVaultKey,
  tryUnlockWithPersistedKey,
  unlockVaultWithPassphrase,
} from "./crypto.js";
import { el } from "./dom.js";
import { createBrandMark, createSidebarCollapseIcon, createSidebarIcon } from "./icons.js";
import {
  animateElement,
  animateExit,
  animatePop,
  createMotionScope,
  moveSpringIndicator,
  preloadMotionLibrary,
  runViewTransition,
  triggerBrandMorph,
  triggerBrandTogglePulse,
} from "./motion.js";
import { refreshMermaidDiagrams } from "./renderers.js";
import {
  formatWorkbenchRoute,
  MAIN_BRANCH_SLUG,
  parseWorkbenchRoute,
  PRIMARY_WORKBENCH_VIEW_BY_KIND,
  PRIMARY_WORKBENCH_VIEWS,
  resolvePrimaryViewByRoute,
} from "./shared.js";
import { createSidebarTooltipController } from "./sidebar_tooltip.js";
import { createReaderStateStore } from "./state.js";
import { createKeyboardShortcutController } from "./shortcuts.js";
import { renderDailyFeedView } from "./views/daily.js";
import { createEmptyDeckState, renderPaperDeckView } from "./views/deck.js";
import {
  createEmptyInnovationFilters,
  parseInnovationRouteQuery,
  renderInnovationsView,
} from "./views/innovations.js";
import {
  createEmptyInsightsState,
  parseInsightsRouteQuery,
  renderInsightsView,
  resetInsightsPages,
} from "./views/insights.js";
import { renderPaperReportView } from "./views/paper.js";

const DEFAULT_TOAST_DURATION_MS = 4200;
const DEFAULT_BRAND_PULSE_DURATION_MS = 360;
const DEFAULT_TOOLTIP_DELAY_MS = 110;
const DEFAULT_SEARCH_DEBOUNCE_MS = 150;

async function defaultFetchVault() {
  const response = await fetch("./vault.enc", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`无法加载加密数据包 (${response.status})`);
  }
  return response.json();
}

function triggerBrowserJsonDownload(doc, jsonText) {
  if (
    typeof window === "undefined" ||
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof doc?.createElement !== "function"
  ) {
    return;
  }
  const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = objectUrl;
  link.setAttribute("download", `paperradar-state-${new Date().toISOString().slice(0, 10)}.json`);
  link.click?.();
  const timer = setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  timer?.unref?.();
}

export async function mountWorkbench({
  root,
  fetchVault = defaultFetchVault,
  crypto = globalThis.crypto,
  storage = globalThis.localStorage,
  initialHash = "#/daily",
  onExportState = null,
  toastDurationMs = DEFAULT_TOAST_DURATION_MS,
  brandPulseDurationMs = DEFAULT_BRAND_PULSE_DURATION_MS,
  tooltipDelayMs = DEFAULT_TOOLTIP_DELAY_MS,
  searchDebounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
} = {}) {
  if (!root) {
    throw new Error("mountWorkbench requires a target root element.");
  }

  const doc = root.ownerDocument || globalThis.document;
  const stateStore = createReaderStateStore(storage);

  // Lazy non-blocking motion CDN preload in real browsers; zero-op in Node/offline
  preloadMotionLibrary();

  let route = initialHash || "#/daily";
  let destroyed = false;
  let vaultEnvelope = null;
  let rawVaultPayload = null;
  let activeBranch = MAIN_BRANCH_SLUG;
  let branchMenuOpen = false;
  let unlockError = "";
  let draftPassphrase = "";
  let rememberDevice = false;
  const initialParsedRoute = parseWorkbenchRoute(route);
  let innovationFilterState = {
    ...createEmptyInnovationFilters(),
    ...(initialParsedRoute.kind === "innovations" ? parseInnovationRouteQuery(route) || {} : {}),
  };
  let insightsViewState = {
    ...createEmptyInsightsState(),
    ...(initialParsedRoute.kind === "insights" ? parseInsightsRouteQuery(route) || {} : {}),
  };
  let dailyStatusFilter = "all";
  let dailyPage = 1;
  let deckState = createEmptyDeckState();
  let paperReturnRoute = "#/daily";
  let pendingUnlockReveal = false;
  let pendingFocusInnovationSearch = false;

  let unlockedShell = null;
  let lockedShell = null;
  let activeViewRoot = null;
  let activeViewKind = null;
  let activeViewCleanups = [];
  let activeViewSyncHooks = [];
  let activePaginationHandler = null;
  let toastDismissTimer = null;
  let activeToastExitHandle = null;
  let pendingFocusRafId = null;
  const activeTimers = new Set();
  const motionScope = createMotionScope();

  function getHostWindow() {
    return doc?.defaultView || (typeof window !== "undefined" ? window : null);
  }

  function isMobileViewport() {
    const win = getHostWindow();
    return typeof win?.innerWidth === "number" && win.innerWidth > 0 && win.innerWidth <= 900;
  }

  function cancelPendingFocusRaf() {
    if (pendingFocusRafId === null) return;
    const cancelRaf = doc?.defaultView?.cancelAnimationFrame || globalThis.cancelAnimationFrame;
    if (typeof cancelRaf === "function") {
      try {
        cancelRaf(pendingFocusRafId);
      } catch {}
    }
    pendingFocusRafId = null;
  }

  function trackTimer(fn, delayMs) {
    const timer = setTimeout(() => {
      activeTimers.delete(timer);
      if (!destroyed) fn();
    }, delayMs);
    timer?.unref?.();
    activeTimers.add(timer);
    return timer;
  }

  function clearTrackedTimer(timer) {
    if (!timer) return;
    clearTimeout(timer);
    activeTimers.delete(timer);
  }

  function clearAllTimersAndAnimations() {
    cancelPendingFocusRaf();
    clearTrackedTimer(toastDismissTimer);
    toastDismissTimer = null;
    activeToastExitHandle = null;
    for (const timer of Array.from(activeTimers)) {
      clearTimeout(timer);
    }
    activeTimers.clear();
    motionScope.cancelAll();
  }

  const sidebarTooltipController = createSidebarTooltipController({
    doc,
    getWindow: getHostWindow,
    getTooltipEl: () => unlockedShell?.sidebarTooltipEl || null,
    getSidebarEl: () => unlockedShell?.sidebarEl || null,
    isSidebarCollapsed: () => Boolean(stateStore.getState().sidebarCollapsed),
    isMobileViewport,
    delayMs: tooltipDelayMs,
  });

  function cleanupActiveView() {
    const cleanups = activeViewCleanups;
    activeViewCleanups = [];
    activeViewSyncHooks = [];
    activePaginationHandler = null;
    activeViewRoot = null;
    activeViewKind = null;
    for (const fn of cleanups) {
      try {
        fn();
      } catch {}
    }
  }

  function getBranchCatalog(payload = rawVaultPayload) {
    if (!payload) return [];
    const mainPapersCount = Array.isArray(payload.papers) ? payload.papers.length : 0;
    const rawList = Array.isArray(payload.branches) ? payload.branches : [];
    const normalized = [];
    let hasMain = false;
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const slug = String(item.slug || "").trim();
      if (!slug) continue;
      const isMain = Boolean(item.is_main) || slug === MAIN_BRANCH_SLUG;
      if (isMain) hasMain = true;
      normalized.push({
        slug: isMain ? MAIN_BRANCH_SLUG : slug,
        name: String(item.name || (isMain ? "主干" : slug)).trim(),
        description: String(item.description || "").trim(),
        created_at: String(item.created_at || "").trim(),
        is_main: isMain,
        seeded_from_main: Boolean(item.seeded_from_main),
        paper_count: Number.isFinite(Number(item.paper_count))
          ? Number(item.paper_count)
          : isMain
            ? mainPapersCount
            : Array.isArray(payload.branch_payloads?.[slug]?.papers)
              ? payload.branch_payloads[slug].papers.length
              : 0,
      });
    }
    if (!hasMain) {
      normalized.unshift({
        slug: MAIN_BRANCH_SLUG,
        name: "主干",
        description: "",
        created_at: "",
        is_main: true,
        seeded_from_main: false,
        paper_count: mainPapersCount,
      });
    } else {
      normalized.sort((a, b) => (a.is_main === b.is_main ? 0 : a.is_main ? -1 : 1));
    }
    return normalized;
  }

  function hasProjectBranches(payload = rawVaultPayload) {
    return getBranchCatalog(payload).some((entry) => !entry.is_main && entry.slug !== MAIN_BRANCH_SLUG);
  }

  function getBranchMeta(slug = activeBranch, payload = rawVaultPayload) {
    const catalog = getBranchCatalog(payload);
    return (
      catalog.find((entry) => entry.slug === slug) ||
      catalog[0] || {
        slug: MAIN_BRANCH_SLUG,
        name: "主干",
        description: "",
        created_at: "",
        is_main: true,
        seeded_from_main: false,
        paper_count: 0,
      }
    );
  }

  function getActiveBranchPayload() {
    if (!rawVaultPayload) return null;
    if (activeBranch === MAIN_BRANCH_SLUG) {
      return rawVaultPayload;
    }
    return rawVaultPayload.branch_payloads?.[activeBranch] || rawVaultPayload;
  }

  function isKnownBranch(slug, payload = rawVaultPayload) {
    if (!slug || slug === MAIN_BRANCH_SLUG) return true;
    const catalog = getBranchCatalog(payload);
    return catalog.some((entry) => entry.slug === slug) && Boolean(payload?.branch_payloads?.[slug]);
  }

  function resolveRouteAgainstVault(rawHash, payload = rawVaultPayload) {
    const parsed = parseWorkbenchRoute(rawHash);
    if (!payload) {
      const canonicalHash = formatWorkbenchRoute({
        branch: parsed.branch,
        kind: parsed.kind,
        paperId: parsed.paperId,
        query: parsed.query,
      });
      return {
        ...parsed,
        canonicalHash,
        unknownBranchSlug: "",
      };
    }

    if (isKnownBranch(parsed.branch, payload)) {
      const canonicalHash = formatWorkbenchRoute({
        branch: parsed.branch,
        kind: parsed.kind,
        paperId: parsed.paperId,
        query: parsed.query,
      });
      return {
        ...parsed,
        canonicalHash,
        unknownBranchSlug: "",
      };
    }

    let fallbackKind = parsed.kind;
    let fallbackPaperId = "";
    const fallbackQuery = "";
    if (parsed.kind === "paper") {
      const mainHasPaper = (payload.papers || []).some((p) => p.paper_id === parsed.paperId);
      if (mainHasPaper) {
        fallbackKind = "paper";
        fallbackPaperId = parsed.paperId;
      } else {
        fallbackKind = "daily";
        fallbackPaperId = "";
      }
    }

    const canonicalHash = formatWorkbenchRoute({
      branch: MAIN_BRANCH_SLUG,
      kind: fallbackKind,
      paperId: fallbackPaperId,
      query: fallbackQuery,
    });
    return {
      branch: MAIN_BRANCH_SLUG,
      kind: fallbackKind,
      paperId: fallbackPaperId,
      query: fallbackQuery,
      explicitBranch: false,
      recognized: true,
      canonicalHash,
      unknownBranchSlug: parsed.branch,
    };
  }

  function resetPerBranchTransientState(nextBranch) {
    dailyStatusFilter = "all";
    dailyPage = 1;
    deckState = createEmptyDeckState();
    innovationFilterState = createEmptyInnovationFilters();
    insightsViewState = createEmptyInsightsState();
    paperReturnRoute = formatWorkbenchRoute({ branch: nextBranch, kind: "daily" });
    stateStore.setActiveBranch(nextBranch);
  }

  function hydrateInnovationFiltersFromRoute(targetRoute) {
    const parsedRoute = parseWorkbenchRoute(targetRoute);
    if (parsedRoute.kind !== "innovations") return;
    const parsed = parseInnovationRouteQuery(targetRoute);
    if (parsed) {
      innovationFilterState = {
        ...createEmptyInnovationFilters(),
        ...parsed,
      };
    }
  }

  function hydrateInsightsStateFromRoute(targetRoute) {
    const parsedRoute = parseWorkbenchRoute(targetRoute);
    if (parsedRoute.kind !== "insights") return;
    const parsed = parseInsightsRouteQuery(targetRoute);
    if (parsed) {
      const pageResets = parsed.domains ? resetInsightsPages() : {};
      if (parsed.drillSelection) {
        pageResets.drilldownPage = 1;
      }
      if (parsed.selectedPaperIds) {
        pageResets.synthesisPage = 1;
      }
      insightsViewState = {
        ...insightsViewState,
        ...pageResets,
        ...parsed,
      };
    }
  }

  function syncDocumentTheme() {
    const theme = stateStore.getState().theme;
    if (doc?.documentElement) {
      doc.documentElement.setAttribute("data-theme", theme);
    }
    return theme;
  }

  function routeKind() {
    const parsed = parseWorkbenchRoute(route);
    if (parsed.kind === "paper") return "paper";
    return PRIMARY_WORKBENCH_VIEW_BY_KIND[parsed.kind]?.kind || "daily";
  }

  function getValidBasketPaperIds() {
    const activePayload = getActiveBranchPayload();
    const known = new Set((activePayload?.papers || []).map((p) => p.paper_id));
    return stateStore.getState().contrastBasketIds.filter((id) => known.has(id));
  }

  async function ensureEnvelope() {
    if (!vaultEnvelope) {
      vaultEnvelope = await fetchVault();
    }
    return vaultEnvelope;
  }

  function dismissToast({ immediate = false } = {}) {
    clearTrackedTimer(toastDismissTimer);
    toastDismissTimer = null;
    if (activeToastExitHandle) {
      motionScope.cancel(activeToastExitHandle);
      activeToastExitHandle = null;
    }
    const toastRegion = unlockedShell?.toastRegionEl;
    if (!toastRegion) return;
    const existingToast = toastRegion.querySelector?.('[data-role="toast"]');
    if (!existingToast || immediate) {
      toastRegion.replaceChildren();
      return;
    }
    activeToastExitHandle = motionScope.track(
      animateExit(
        existingToast,
        {
          opacity: [1, 0],
          transform: ["translateY(0px) scale(1)", "translateY(8px) scale(0.98)"],
        },
        {
          duration: 160,
          win: getHostWindow(),
          onComplete() {
            activeToastExitHandle = null;
            if (existingToast.parentNode === toastRegion) {
              toastRegion.replaceChildren();
            }
          },
        }
      )
    );
  }

  function showToast({
    message,
    tone = "cobalt",
    actionLabel = "",
    actionId = "toast-action",
    onAction = null,
    durationMs = toastDurationMs,
  }) {
    if (destroyed || !unlockedShell?.toastRegionEl) return;
    dismissToast({ immediate: true });

    const toastButtons = [];
    if (actionLabel && typeof onAction === "function") {
      toastButtons.push(
        el(doc, "button", {
          type: "button",
          className: "btn toast-action-btn",
          dataset: { action: actionId },
          textContent: actionLabel,
          onClick: () => {
            dismissToast({ immediate: true });
            onAction();
          },
        })
      );
    }

    toastButtons.push(
      el(doc, "button", {
        type: "button",
        className: "toast-close-btn",
        "aria-label": "关闭提示",
        dataset: { action: "dismiss-toast" },
        textContent: "×",
        onClick: () => dismissToast(),
      })
    );

    const toastCard = el(
      doc,
      "div",
      {
        className: `toast-card toast-tone-${tone}`,
        role: "status",
        dataset: { role: "toast", tone },
      },
      [
        el(doc, "span", { className: "toast-message", textContent: message }),
        el(doc, "div", { className: "toast-actions" }, toastButtons),
      ]
    );

    unlockedShell.toastRegionEl.replaceChildren(toastCard);
    motionScope.track(
      animateElement(
        toastCard,
        {
          opacity: [0, 1],
          transform: ["translateY(10px) scale(0.98)", "translateY(0px) scale(1)"],
        },
        { win: getHostWindow() }
      )
    );

    if (Number.isFinite(durationMs) && durationMs > 0) {
      toastDismissTimer = trackTimer(() => {
        dismissToast();
      }, durationMs);
    }
  }

  function showBasketToast(paperId, added) {
    const count = stateStore.getState().contrastBasketIds.length;
    const activePayload = getActiveBranchPayload();
    const paper = (activePayload?.papers || []).find((item) => item.paper_id === paperId);
    const shortTitle = paper?.title_zh
      ? paper.title_zh.length > 18
        ? `${paper.title_zh.slice(0, 18)}…`
        : paper.title_zh
      : "";
    const verb = added ? "已加入对比篮" : "已移出对比篮";
    const message = shortTitle ? `${verb}（${count} 篇）：${shortTitle}` : `${verb}（当前 ${count} 篇）`;

    showToast({
      message,
      tone: "cobalt",
      actionLabel: count > 0 ? "一键对比" : "",
      actionId: "toast-open-synthesis",
      onAction: count > 0 ? () => openSynthesisTable(stateStore.getState().contrastBasketIds) : null,
    });
  }

  function handleExportState() {
    const jsonText = stateStore.exportBackupJson();
    if (typeof onExportState === "function") {
      onExportState(jsonText);
    } else {
      triggerBrowserJsonDownload(doc, jsonText);
    }
    return jsonText;
  }

  function handleToggleTheme() {
    stateStore.toggleTheme();
    runViewTransition(doc, () => {
      syncDocumentTheme();
      syncSidebarControlMetadata();
      if (activeViewRoot) {
        refreshMermaidDiagrams(doc, activeViewRoot);
      }
    });
  }

  function handleToggleSidebar() {
    sidebarTooltipController.hide();
    setBranchMenuOpen(false);
    const collapsed = stateStore.toggleSidebarCollapsed();
    syncShellChrome({ animateNav: true });
    if (unlockedShell?.brandMarkEl) {
      motionScope.track(
        triggerBrandTogglePulse(unlockedShell.brandMarkEl, {
          collapsed,
          durationMs: brandPulseDurationMs,
          win: getHostWindow(),
        })
      );
    }
  }

  let branchMenuListenersAttached = false;

  function attachBranchMenuDismissListeners() {
    if (branchMenuListenersAttached || typeof doc?.addEventListener !== "function") return;
    doc.addEventListener("click", onDocumentClick);
    branchMenuListenersAttached = true;
  }

  function detachBranchMenuDismissListeners() {
    if (!branchMenuListenersAttached || typeof doc?.removeEventListener !== "function") return;
    doc.removeEventListener("click", onDocumentClick);
    branchMenuListenersAttached = false;
  }

  function setBranchMenuOpen(nextOpen) {
    branchMenuOpen = Boolean(nextOpen);
    const switcher = unlockedShell?.branchSwitcher;
    if (!switcher) {
      branchMenuOpen = false;
      detachBranchMenuDismissListeners();
      return;
    }
    switcher.triggerBtn.setAttribute("aria-expanded", branchMenuOpen ? "true" : "false");
    switcher.rootEl.classList.toggle("is-menu-open", branchMenuOpen);
    switcher.menuEl.dataset.open = branchMenuOpen ? "true" : "false";
    switcher.menuEl.classList.toggle("is-open", branchMenuOpen);
    if (branchMenuOpen) {
      switcher.menuEl.removeAttribute("hidden");
      switcher.menuEl.hidden = false;
      sidebarTooltipController.hide();
      attachBranchMenuDismissListeners();
      const collapsedDesktop = Boolean(stateStore.getState().sidebarCollapsed) && !isMobileViewport();
      if (collapsedDesktop && typeof switcher.triggerBtn.getBoundingClientRect === "function") {
        const rect = switcher.triggerBtn.getBoundingClientRect();
        if (rect && (rect.top > 0 || rect.height > 0)) {
          switcher.menuEl.style.setProperty("--branch-popover-top", `${Math.max(12, Math.round(rect.top))}px`);
        }
      }
    } else {
      switcher.menuEl.setAttribute("hidden", "");
      switcher.menuEl.hidden = true;
      detachBranchMenuDismissListeners();
    }
  }

  function selectBranch(nextSlug) {
    setBranchMenuOpen(false);
    const targetSlug = String(nextSlug || "").trim() || MAIN_BRANCH_SLUG;
    if (!rawVaultPayload) return;
    if (!isKnownBranch(targetSlug, rawVaultPayload)) return;
    if (targetSlug === activeBranch) return;
    const currentKind = routeKind();
    const targetKind = currentKind === "paper" ? "daily" : currentKind;
    navigateTo(formatWorkbenchRoute({ branch: targetSlug, kind: targetKind }), {
      useTransition: true,
    });
  }

  function lockVault() {
    shortcutController.detach();
    clearPersistedVaultKey(storage);
    sidebarTooltipController.hide();
    setBranchMenuOpen(false);
    dismissToast({ immediate: true });
    cleanupActiveView();
    clearAllTimersAndAnimations();
    rawVaultPayload = null;
    activeBranch = MAIN_BRANCH_SLUG;
    unlockedShell = null;
    draftPassphrase = "";
    rememberDevice = false;
    unlockError = "";
    resetPerBranchTransientState(MAIN_BRANCH_SLUG);
    pendingUnlockReveal = false;
    pendingFocusInnovationSearch = false;
    renderLockedScreen();
  }

  function openSynthesisTable(paperIds = []) {
    const deduped = Array.from(
      new Set(
        (Array.isArray(paperIds) ? paperIds : [])
          .map((id) => String(id || "").trim())
          .filter(Boolean)
      )
    );
    insightsViewState = {
      ...insightsViewState,
      activeTab: "synthesis",
      selectedPaperIds: deduped,
      synthesisInitialized: deduped.length > 0,
      synthesisPage: 1,
      candidatePage: 1,
    };
    navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "insights" }));
  }

  function syncMountedViewStateInPlace(readerState, { changeType = "bulk", paperId = "" } = {}) {
    for (const syncHook of activeViewSyncHooks) {
      try {
        const handled = syncHook(readerState, { changeType, paperId });
        if (handled === true) return true;
      } catch {
        // Fall back to full remount if a view sync hook throws
      }
    }
    return activeViewKind === "innovations";
  }

  function handleStateUpdate(changeType, paperId = "") {
    const nextState = stateStore.getState();
    syncShellChrome({ animateNav: false });

    if (changeType === "basket") {
      if (unlockedShell?.basketCountBtn) {
        motionScope.track(animatePop(unlockedShell.basketCountBtn, { scale: 1.09, win: getHostWindow() }));
      }
      const added = nextState.contrastBasketIds.includes(paperId);
      showBasketToast(paperId, added);
    }

    if (changeType === "pageSize") {
      shortcutController.clearListFocus();
    }

    const handledInPlace = syncMountedViewStateInPlace(nextState, { changeType, paperId });
    if (!handledInPlace && rawVaultPayload) {
      mountActiveView();
    }
  }

  function createSharedActions() {
    return {
      onToggleDomain(domainId) {
        stateStore.toggleDomain(domainId);
        handleStateUpdate("domain");
      },
      onClearDomains() {
        stateStore.clearDomains();
        handleStateUpdate("domain");
      },
      onToggleRead(paperId) {
        stateStore.toggleRead(paperId);
        handleStateUpdate("read", paperId);
      },
      onToggleStar(paperId) {
        stateStore.toggleStar(paperId);
        handleStateUpdate("star", paperId);
      },
      onToggleBasket(paperId) {
        stateStore.toggleBasket(paperId);
        handleStateUpdate("basket", paperId);
      },
      onSetListPageSize(size) {
        stateStore.setListPageSize(size);
        handleStateUpdate("pageSize");
      },
      onSetDeckPageSize(size) {
        stateStore.setDeckPageSize(size);
        handleStateUpdate("pageSize");
      },
      onStepPage(delta) {
        if (typeof activePaginationHandler?.stepPage === "function") {
          return activePaginationHandler.stepPage(delta) === true;
        }
        return false;
      },
      formatPaperHref(paperId) {
        return formatWorkbenchRoute({ branch: activeBranch, kind: "paper", paperId });
      },
      formatInnovationFocusHref(innovationId) {
        return formatWorkbenchRoute({
          branch: activeBranch,
          kind: "innovations",
          query: `focus=${encodeURIComponent(innovationId)}`,
        });
      },
      onOpenPaper(paperId) {
        navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "paper", paperId }));
      },
      onBackToDaily() {
        navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "daily" }));
      },
      onBackFromPaper() {
        navigateTo(
          paperReturnRoute || formatWorkbenchRoute({ branch: activeBranch, kind: "daily" })
        );
      },
      onDrillInnovations(filters = {}) {
        innovationFilterState = {
          ...createEmptyInnovationFilters(),
          ...filters,
        };
        navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "innovations" }));
      },
      onFocusInnovation(innovationId) {
        navigateTo(
          formatWorkbenchRoute({
            branch: activeBranch,
            kind: "innovations",
            query: `focus=${encodeURIComponent(innovationId)}`,
          })
        );
      },
      onOpenSynthesis(paperIds = []) {
        openSynthesisTable(paperIds);
      },
      onFocusInnovationSearch() {
        focusInnovationSearch();
      },
      onFocusSearch() {
        focusContextualSearch();
      },
      onToggleSidebar() {
        handleToggleSidebar();
      },
      onToggleTheme() {
        handleToggleTheme();
      },
      onShowToast(options) {
        showToast(options);
      },
      onDismissToast() {
        dismissToast();
      },
    };
  }

  function renderActiveRouteView() {
    const sharedActions = createSharedActions();
    const viewCleanups = [];
    const viewSyncHooks = [];
    const viewMountHooks = [];
    const registerCleanup = (fn) => {
      if (typeof fn === "function") viewCleanups.push(fn);
    };
    const registerStateSync = (fn) => {
      if (typeof fn === "function") viewSyncHooks.push(fn);
    };
    const registerMount = (fn) => {
      if (typeof fn === "function") viewMountHooks.push(fn);
    };
    const registerPaginationHandler = (handler) => {
      activePaginationHandler = handler || null;
    };
    const onPageChanged = () => {
      shortcutController.clearListFocus();
    };
    const shellHooks = {
      registerCleanup,
      registerStateSync,
      registerMount,
      registerPaginationHandler,
      onPageChanged,
      searchDebounceMs,
      showToast,
      dismissToast,
      overlayRegion: unlockedShell?.overlayRegionEl || null,
    };

    const justUnlocked = pendingUnlockReveal;
    pendingUnlockReveal = false;

    let element;
    const activePayload = getActiveBranchPayload();
    const parsedRoute = parseWorkbenchRoute(route);
    const kind = routeKind();

    if (kind === "deck") {
      element = renderPaperDeckView({
        doc,
        payload: activePayload,
        deckState,
        onUpdateDeckState(nextState) {
          deckState = nextState;
        },
        readerState: stateStore.getState(),
        actions: sharedActions,
        ...shellHooks,
      });
    } else if (kind === "insights") {
      element = renderInsightsView({
        doc,
        payload: activePayload,
        insightsState: insightsViewState,
        onUpdateInsightsState(nextState) {
          insightsViewState = nextState;
        },
        readerState: stateStore.getState(),
        actions: sharedActions,
        ...shellHooks,
      });
    } else if (kind === "innovations") {
      element = renderInnovationsView({
        doc,
        payload: activePayload,
        filterState: innovationFilterState,
        onUpdateFilterState(nextState) {
          innovationFilterState = nextState;
        },
        readerState: stateStore.getState(),
        actions: sharedActions,
        ...shellHooks,
      });
    } else if (kind === "paper") {
      const paperId = parsedRoute.paperId;
      element = renderPaperReportView({
        doc,
        payload: activePayload,
        paperId,
        readerState: stateStore.getState(),
        returnOrigin: resolvePrimaryViewByRoute(paperReturnRoute)?.kind || "daily",
        actions: sharedActions,
        ...shellHooks,
      });
    } else {
      element = renderDailyFeedView({
        doc,
        payload: activePayload,
        readerState: stateStore.getState(),
        dailyStatusFilter,
        onChangeDailyStatusFilter(nextStatus) {
          if (nextStatus === "all" || nextStatus === "unread" || nextStatus === "starred") {
            dailyStatusFilter = nextStatus;
          }
        },
        dailyPage,
        onChangeDailyPage(nextPage) {
          const parsed = Number.parseInt(String(nextPage ?? 1), 10);
          dailyPage = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
        },
        justUnlocked,
        actions: sharedActions,
        ...shellHooks,
      });
    }

    return {
      kind,
      element,
      cleanups: viewCleanups,
      syncHooks: viewSyncHooks,
      mountHooks: viewMountHooks,
    };
  }

  function buildActiveBranchBanner() {
    if (activeBranch === MAIN_BRANCH_SLUG || !hasProjectBranches(rawVaultPayload)) {
      return null;
    }
    const meta = getBranchMeta(activeBranch);
    const metaNodes = [
      el(doc, "span", { className: "active-branch-pill", textContent: "项目分支" }),
      el(doc, "strong", { className: "active-branch-name", textContent: meta.name }),
      el(doc, "span", {
        className: "active-branch-count",
        textContent: `${meta.paper_count} 篇`,
      }),
      meta.description
        ? el(doc, "span", { className: "active-branch-desc", textContent: meta.description })
        : null,
    ].filter(Boolean);

    return el(
      doc,
      "aside",
      {
        className: "active-branch-banner",
        role: "region",
        "aria-label": `当前项目分支：${meta.name}`,
        dataset: {
          role: "active-branch-badge",
          branchSlug: meta.slug,
        },
      },
      [
        el(doc, "div", { className: "active-branch-info" }, [
          el(doc, "span", { className: "active-branch-icon", "aria-hidden": "true" }, [
            createSidebarIcon(doc, "branch", { size: 15 }),
          ]),
          el(doc, "div", { className: "active-branch-text" }, metaNodes),
        ]),
        el(doc, "button", {
          type: "button",
          className: "btn btn-compact active-branch-return-btn",
          dataset: { action: "switch-to-main" },
          textContent: "返回主干",
          onClick: () => selectBranch(MAIN_BRANCH_SLUG),
        }),
      ]
    );
  }

  function mountActiveView() {
    if (destroyed || !rawVaultPayload || !unlockedShell) return;
    cleanupActiveView();
    const { kind, element, cleanups, syncHooks, mountHooks } = renderActiveRouteView();
    activeViewKind = kind;
    activeViewRoot = element;
    activeViewCleanups = cleanups;
    activeViewSyncHooks = syncHooks;
    unlockedShell.mainContainerEl.className = `app-main app-main-${kind}`;
    const branchBannerEl = buildActiveBranchBanner();
    unlockedShell.mainContainerEl.replaceChildren(...[branchBannerEl, element].filter(Boolean));
    for (const onMount of mountHooks || []) {
      try {
        onMount();
      } catch {}
    }
  }

  function syncSidebarControlMetadata(currentState = stateStore.getState()) {
    const themeLabel = currentState.theme === "light" ? "切换深色" : "切换浅色";
    if (lockedShell?.themeToggleBtn) {
      lockedShell.themeToggleBtn.textContent = themeLabel;
    }
    if (!unlockedShell) {
      return;
    }

    const collapsed = Boolean(currentState.sidebarCollapsed);
    const collapseLabel = collapsed ? "展开侧边栏" : "折叠侧边栏";
    unlockedShell.collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    unlockedShell.collapseBtn.setAttribute("aria-label", collapseLabel);
    unlockedShell.collapseBtn.dataset.tooltipLabel = collapseLabel;

    const basketCount = currentState.contrastBasketIds.length;
    const basketLabel = `对比篮（${basketCount} 篇）`;
    unlockedShell.basketBadgeEl.textContent = String(basketCount);
    unlockedShell.basketBadgeEl.dataset.count = String(basketCount);
    unlockedShell.basketCountBtn.dataset.count = String(basketCount);
    unlockedShell.basketCountBtn.setAttribute("aria-label", basketLabel);
    unlockedShell.basketCountBtn.dataset.tooltipLabel = basketLabel;
    unlockedShell.basketCountBtn.classList.toggle("has-items", basketCount > 0);

    unlockedShell.themeLabelEl.textContent = themeLabel;
    unlockedShell.themeToggleBtn.setAttribute("aria-label", themeLabel);
    unlockedShell.themeToggleBtn.dataset.tooltipLabel = themeLabel;

    const switcher = unlockedShell.branchSwitcher;
    if (switcher) {
      const meta = getBranchMeta(activeBranch);
      const isProject = !meta.is_main && meta.slug !== MAIN_BRANCH_SLUG;
      const triggerAria = `切换雷达分支：当前 ${meta.name}（${meta.paper_count} 篇）`;
      switcher.rootEl.classList.toggle("is-project-branch", isProject);
      switcher.rootEl.dataset.activeBranch = meta.slug;
      switcher.triggerBtn.classList.toggle("is-project-branch", isProject);
      switcher.triggerBtn.setAttribute("aria-label", triggerAria);
      switcher.triggerBtn.dataset.tooltipLabel = `当前分支：${meta.name}`;
      switcher.triggerNameEl.textContent = meta.name;
      switcher.triggerCountEl.textContent = `${meta.paper_count}`;
      for (const [slug, optionBtn] of switcher.optionEls.entries()) {
        const selected = slug === activeBranch;
        optionBtn.setAttribute("aria-selected", selected ? "true" : "false");
        optionBtn.classList.toggle("is-selected", selected);
      }
    }

    sidebarTooltipController.refresh();
  }

  function syncShellChrome({ animateNav = true } = {}) {
    const currentState = stateStore.getState();
    syncDocumentTheme();

    if (!unlockedShell) {
      syncSidebarControlMetadata(currentState);
      return;
    }

    const collapsed = Boolean(currentState.sidebarCollapsed);
    const isProjectBranch = activeBranch !== MAIN_BRANCH_SLUG;
    unlockedShell.shellEl.classList.toggle("is-sidebar-collapsed", collapsed);
    unlockedShell.shellEl.classList.toggle("is-project-branch", isProjectBranch);
    unlockedShell.shellEl.dataset.sidebarCollapsed = String(collapsed);
    unlockedShell.shellEl.dataset.activeBranch = activeBranch;
    if (collapsed && !isMobileViewport()) {
      unlockedShell.homeLink.setAttribute("tabindex", "-1");
    } else {
      unlockedShell.homeLink.removeAttribute("tabindex");
    }

    const homeHref = formatWorkbenchRoute({ branch: activeBranch, kind: "daily" });
    unlockedShell.homeLink.href = homeHref;
    unlockedShell.homeLink.setAttribute("href", homeHref);

    syncSidebarControlMetadata(currentState);

    const activePrimaryKind = resolvePrimaryViewByRoute(route)?.kind || null;

    let activeTab = null;
    for (const view of PRIMARY_WORKBENCH_VIEWS) {
      const tabEl = unlockedShell.navTabs[view.kind];
      const nextHref = formatWorkbenchRoute({ branch: activeBranch, kind: view.kind });
      tabEl.href = nextHref;
      tabEl.setAttribute("href", nextHref);
      const active = activePrimaryKind === view.kind;
      tabEl.classList.toggle("is-active", active);
      if (active) {
        tabEl.setAttribute("aria-current", "page");
        activeTab = tabEl;
      } else {
        tabEl.removeAttribute("aria-current");
      }
    }

    motionScope.track(
      moveSpringIndicator(unlockedShell.navIndicatorEl, activeTab, unlockedShell.primaryNavEl, {
        win: getHostWindow(),
        immediate: !animateNav,
      })
    );
  }

  function buildUnlockedShell() {
    const currentState = stateStore.getState();
    const brandMarkEl = createBrandMark(doc);

    const homeLink = el(
      doc,
      "a",
      {
        href: "#/daily",
        className: "masthead-home-link",
        dataset: { action: "go-home" },
        tabindex: currentState.sidebarCollapsed && !isMobileViewport() ? "-1" : undefined,
        onMouseEnter: () => {
          if (stateStore.getState().sidebarCollapsed && !isMobileViewport()) return;
          motionScope.track(triggerBrandMorph(brandMarkEl, { win: getHostWindow() }));
        },
        onClick: (evt) => {
          evt.preventDefault();
          navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "daily" }));
        },
      },
      [
        brandMarkEl,
        el(doc, "span", { className: "masthead-wordmark", textContent: "PaperRadar" }),
      ]
    );

    const collapseBtn = el(
      doc,
      "button",
      {
        type: "button",
        className: "btn sidebar-collapse-btn",
        dataset: {
          action: "toggle-sidebar",
          tooltipLabel: currentState.sidebarCollapsed ? "展开侧边栏" : "折叠侧边栏",
          tooltipKbd: "[",
          tooltipAlways: "true",
        },
        "aria-expanded": currentState.sidebarCollapsed ? "false" : "true",
        "aria-label": currentState.sidebarCollapsed ? "展开侧边栏" : "折叠侧边栏",
        onClick: () => handleToggleSidebar(),
      },
      [createSidebarCollapseIcon(doc)]
    );

    const masthead = el(doc, "header", { className: "masthead" }, [
      el(doc, "div", { className: "masthead-bar" }, [
        el(doc, "h1", { className: "masthead-title" }, [homeLink]),
        collapseBtn,
      ]),
      el(
        doc,
        "div",
        {
          className: "masthead-subtitle-wrap",
          dataset: { role: "masthead-subtitle-wrap" },
        },
        [
          el(doc, "p", {
            className: "masthead-subtitle",
            textContent: "私密学术晨读与创新脉络工作台",
          }),
        ]
      ),
    ]);

    const navIndicatorEl = el(doc, "span", {
      className: "nav-indicator",
      "aria-hidden": "true",
      dataset: { role: "nav-indicator", visible: "false" },
    });

    const buildPrimaryNavTab = ({ kind, href, action, shortLabel, label, icon }) =>
      el(
        doc,
        "a",
        {
          href,
          className: "view-tab",
          "aria-label": label,
          dataset: { action, shortLabel, tooltipLabel: label },
          onClick: (evt) => {
            evt.preventDefault();
            navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind }));
          },
        },
        [
          el(doc, "span", { className: "sidebar-item-icon", "aria-hidden": "true" }, [
            createSidebarIcon(doc, icon),
          ]),
          el(doc, "span", { className: "sidebar-item-label", textContent: label }),
        ]
      );

    const navTabs = {};
    const primaryNavTabEls = [];
    for (const view of PRIMARY_WORKBENCH_VIEWS) {
      const tabEl = buildPrimaryNavTab({
        kind: view.kind,
        href: formatWorkbenchRoute({ branch: activeBranch, kind: view.kind }),
        action: view.action,
        shortLabel: view.shortLabel,
        label: view.label,
        icon: view.icon,
      });
      navTabs[view.kind] = tabEl;
      primaryNavTabEls.push(tabEl);
    }

    let branchSwitcher = null;
    if (hasProjectBranches(rawVaultPayload)) {
      const catalog = getBranchCatalog(rawVaultPayload);
      const currentMeta = getBranchMeta(activeBranch);
      const triggerNameEl = el(doc, "span", {
        className: "sidebar-branch-name",
        textContent: currentMeta.name,
      });
      const triggerCountEl = el(doc, "span", {
        className: "sidebar-branch-count",
        textContent: String(currentMeta.paper_count),
      });
      const triggerBtn = el(
        doc,
        "button",
        {
          type: "button",
          className:
            activeBranch !== MAIN_BRANCH_SLUG
              ? "btn sidebar-branch-trigger is-project-branch"
              : "btn sidebar-branch-trigger",
          "aria-haspopup": "listbox",
          "aria-expanded": "false",
          "aria-controls": "sidebar-branch-listbox",
          "aria-label": `切换雷达分支：当前 ${currentMeta.name}（${currentMeta.paper_count} 篇）`,
          dataset: {
            action: "toggle-branch-menu",
            tooltipLabel: `当前分支：${currentMeta.name}`,
          },
          onClick: (evt) => {
            evt.stopPropagation?.();
            setBranchMenuOpen(!branchMenuOpen);
          },
        },
        [
          el(doc, "span", { className: "sidebar-item-icon sidebar-branch-icon-slot", "aria-hidden": "true" }, [
            createSidebarIcon(doc, "branch"),
            el(doc, "span", { className: "sidebar-branch-dot", "aria-hidden": "true" }),
          ]),
          el(doc, "span", { className: "sidebar-item-label sidebar-branch-trigger-label" }, [
            triggerNameEl,
            triggerCountEl,
          ]),
          el(doc, "span", { className: "sidebar-branch-caret", "aria-hidden": "true" }, [
            createSidebarIcon(doc, "chevron-down", { size: 13 }),
          ]),
        ]
      );

      const optionEls = new Map();
      const optionNodes = catalog.map((branchEntry) => {
        const selected = branchEntry.slug === activeBranch;
        const optBtn = el(
          doc,
          "button",
          {
            type: "button",
            role: "option",
            className: selected ? "sidebar-branch-option is-selected" : "sidebar-branch-option",
            "aria-selected": selected ? "true" : "false",
            dataset: {
              action: "select-branch",
              branchSlug: branchEntry.slug,
              branchIsMain: String(Boolean(branchEntry.is_main)),
            },
            onClick: (evt) => {
              evt.stopPropagation?.();
              selectBranch(branchEntry.slug);
            },
          },
          [
            el(doc, "span", { className: "sidebar-branch-option-main" }, [
              el(doc, "span", {
                className: "sidebar-branch-option-name",
                textContent: branchEntry.name,
              }),
              el(doc, "span", {
                className: branchEntry.is_main
                  ? "sidebar-branch-kind is-main"
                  : "sidebar-branch-kind is-project",
                textContent: branchEntry.is_main ? "主干" : "项目",
              }),
            ]),
            el(doc, "span", {
              className: "sidebar-branch-option-count",
              dataset: { role: "branch-paper-count" },
              textContent: `${branchEntry.paper_count} 篇`,
            }),
          ]
        );
        optionEls.set(branchEntry.slug, optBtn);
        return optBtn;
      });

      const menuEl = el(
        doc,
        "div",
        {
          id: "sidebar-branch-listbox",
          className: "sidebar-branch-menu",
          role: "listbox",
          "aria-label": "雷达分支列表",
          hidden: true,
          dataset: { role: "branch-menu", open: "false" },
        },
        optionNodes
      );

      const rootEl = el(
        doc,
        "div",
        {
          className:
            activeBranch !== MAIN_BRANCH_SLUG
              ? "sidebar-branch-switcher is-project-branch"
              : "sidebar-branch-switcher",
          dataset: { role: "branch-switcher", activeBranch },
        },
        [triggerBtn, menuEl]
      );

      branchSwitcher = {
        rootEl,
        triggerBtn,
        triggerNameEl,
        triggerCountEl,
        menuEl,
        optionEls,
      };
    }

    const primaryNavEl = el(
      doc,
      "nav",
      {
        className: "primary-view-nav",
        "aria-label": "核心工作台视图切换",
        dataset: { role: "primary-nav" },
      },
      [navIndicatorEl, ...primaryNavTabEls]
    );

    const fileInput = el(doc, "input", {
      type: "file",
      accept: "application/json,.json",
      style: "display:none",
      dataset: { role: "import-state-input" },
      onChange: async (evt) => {
        const file = evt.target?.files?.[0];
        if (!file || typeof file.text !== "function") return;
        try {
          const rawJson = await file.text();
          if (destroyed) return;
          applyImportedState(rawJson);
        } catch {
          // Keep existing valid state intact if imported JSON is invalid
        }
      },
    });

    const initialBasketCount = currentState.contrastBasketIds.length;
    const basketBadgeEl = el(doc, "span", {
      className: "sidebar-basket-badge",
      dataset: { role: "basket-badge", count: String(initialBasketCount) },
      textContent: String(initialBasketCount),
    });

    const initialBasketLabel = `对比篮（${initialBasketCount} 篇）`;
    const basketCountBtn = el(
      doc,
      "button",
      {
        type: "button",
        className:
          initialBasketCount > 0
            ? "btn btn-active-basket sidebar-tool-btn has-items"
            : "btn btn-active-basket sidebar-tool-btn",
        "aria-label": initialBasketLabel,
        dataset: {
          role: "basket-count",
          action: "open-basket-synthesis",
          count: String(initialBasketCount),
          tooltipLabel: initialBasketLabel,
        },
        onClick: () => openSynthesisTable(stateStore.getState().contrastBasketIds),
      },
      [
        el(doc, "span", { className: "sidebar-item-icon", "aria-hidden": "true" }, [
          createSidebarIcon(doc, "basket"),
        ]),
        el(doc, "span", { className: "sidebar-item-label", textContent: "对比篮 " }),
        basketBadgeEl,
      ]
    );

    const buildSidebarToolButton = ({ action, label, icon, onClick }) =>
      el(
        doc,
        "button",
        {
          type: "button",
          className: "btn sidebar-tool-btn",
          "aria-label": label,
          dataset: { action, tooltipLabel: label },
          onClick,
        },
        [
          el(doc, "span", { className: "sidebar-item-icon", "aria-hidden": "true" }, [
            createSidebarIcon(doc, icon),
          ]),
          el(doc, "span", { className: "sidebar-item-label", textContent: label }),
        ]
      );

    const exportBtn = buildSidebarToolButton({
      action: "export-state",
      label: "导出本地记录",
      icon: "export",
      onClick: () => handleExportState(),
    });

    const importBtn = buildSidebarToolButton({
      action: "import-state",
      label: "导入本地记录",
      icon: "import",
      onClick: () => fileInput.click(),
    });

    const initialThemeLabel = currentState.theme === "light" ? "切换深色" : "切换浅色";
    const themeLabelEl = el(doc, "span", {
      className: "sidebar-item-label",
      textContent: initialThemeLabel,
    });

    const themeToggleBtn = el(
      doc,
      "button",
      {
        type: "button",
        className: "btn sidebar-tool-btn sidebar-theme-btn",
        "aria-label": initialThemeLabel,
        dataset: { action: "toggle-theme", tooltipLabel: initialThemeLabel },
        onClick: () => handleToggleTheme(),
      },
      [
        el(
          doc,
          "span",
          { className: "sidebar-item-icon sidebar-theme-icon-slot", "aria-hidden": "true" },
          [
            createSidebarIcon(doc, "moon", { className: "theme-icon-moon" }),
            createSidebarIcon(doc, "sun", { className: "theme-icon-sun" }),
          ]
        ),
        themeLabelEl,
      ]
    );

    const lockBtn = buildSidebarToolButton({
      action: "lock-vault",
      label: "锁定工作台",
      icon: "lock",
      onClick: () => lockVault(),
    });

    const shortcutHelpBtn = el(
      doc,
      "button",
      {
        type: "button",
        className: "btn sidebar-tool-btn sidebar-shortcut-btn",
        dataset: {
          action: "toggle-shortcut-help",
          tooltipLabel: "快捷键",
          tooltipKbd: "?",
        },
        "aria-label": "查看键盘快捷键",
        onClick: () => shortcutController.toggleHelpModal(),
      },
      [
        el(doc, "span", { className: "sidebar-item-icon", "aria-hidden": "true" }, [
          createSidebarIcon(doc, "keyboard"),
        ]),
        el(doc, "span", {
          className: "sidebar-item-label sidebar-shortcut-label",
          textContent: "快捷键",
        }),
        el(doc, "kbd", {
          className: "kbd-cap kbd-cap-subtle sidebar-shortcut-kbd",
          textContent: "?",
        }),
      ]
    );

    for (const trigger of [
      collapseBtn,
      branchSwitcher?.triggerBtn,
      ...primaryNavTabEls,
      basketCountBtn,
      exportBtn,
      importBtn,
      themeToggleBtn,
      lockBtn,
      shortcutHelpBtn,
    ].filter(Boolean)) {
      sidebarTooltipController.bindTrigger(trigger);
    }

    const controlsEl = el(doc, "div", { className: "masthead-controls" }, [
      basketCountBtn,
      exportBtn,
      importBtn,
      fileInput,
      themeToggleBtn,
      lockBtn,
      shortcutHelpBtn,
    ]);

    const sidebarEl = el(
      doc,
      "aside",
      {
        className: "app-sidebar",
        dataset: { role: "sidebar" },
      },
      [masthead, branchSwitcher?.rootEl, primaryNavEl, controlsEl].filter(Boolean)
    );
    sidebarEl.addEventListener("scroll", () => sidebarTooltipController.hide(), { passive: true });

    const mainContainerEl = el(doc, "div", {
      className: `app-main app-main-${routeKind()}`,
      dataset: { role: "main-container" },
    });

    const sidebarTooltipEl = el(doc, "div", {
      id: "sidebar-floating-tooltip",
      className: "sidebar-tooltip",
      role: "tooltip",
      "aria-hidden": "true",
      dataset: { role: "sidebar-tooltip", visible: "false" },
    });

    const toastRegionEl = el(doc, "div", {
      className: "toast-region",
      "aria-live": "polite",
      "aria-atomic": "false",
      dataset: { role: "toast-region" },
    });

    const overlayRegionEl = el(doc, "div", {
      className: "overlay-region",
      dataset: { role: "overlay-region" },
    });

    const shellEl = el(
      doc,
      "div",
      {
        className: currentState.sidebarCollapsed
          ? "workbench-shell is-sidebar-collapsed"
          : "workbench-shell",
        dataset: {
          role: "workbench-shell",
          sidebarCollapsed: String(Boolean(currentState.sidebarCollapsed)),
        },
      },
      [sidebarEl, mainContainerEl, sidebarTooltipEl, toastRegionEl, overlayRegionEl]
    );

    return {
      shellEl,
      sidebarEl,
      sidebarTooltipEl,
      homeLink,
      brandMarkEl,
      collapseBtn,
      branchSwitcher,
      primaryNavEl,
      navIndicatorEl,
      navTabs,
      basketCountBtn,
      basketBadgeEl,
      exportBtn,
      importBtn,
      themeToggleBtn,
      themeLabelEl,
      lockBtn,
      shortcutHelpBtn,
      mainContainerEl,
      toastRegionEl,
      overlayRegionEl,
    };
  }

  function renderLockedScreen() {
    if (destroyed) return;
    syncDocumentTheme();
    const currentState = stateStore.getState();
    const brandMarkEl = createBrandMark(doc);

    const masthead = el(doc, "header", { className: "masthead" }, [
      el(doc, "h1", { className: "masthead-title" }, [
        el(
          doc,
          "a",
          {
            href: "#/daily",
            className: "masthead-home-link",
            dataset: { action: "go-home" },
            onMouseEnter: () => {
              motionScope.track(triggerBrandMorph(brandMarkEl, { win: getHostWindow() }));
            },
            onClick: (evt) => {
              evt.preventDefault();
              navigateTo("#/daily");
            },
          },
          [
            brandMarkEl,
            el(doc, "span", { className: "masthead-wordmark", textContent: "PaperRadar" }),
          ]
        ),
      ]),
      el(doc, "p", { className: "masthead-subtitle", textContent: "私密学术晨读与创新脉络工作台" }),
    ]);

    const themeToggleBtn = el(doc, "button", {
      type: "button",
      className: "btn",
      dataset: { action: "toggle-theme" },
      textContent: currentState.theme === "light" ? "切换深色" : "切换浅色",
      onClick: () => handleToggleTheme(),
    });

    const passInput = el(doc, "input", {
      type: "password",
      name: "passphrase",
      className: "passphrase-input",
      placeholder: "输入主密码以在浏览器内存解密晨读刊",
      autocomplete: "current-password",
      value: draftPassphrase,
      onInput: (evt) => {
        draftPassphrase = evt.target.value;
      },
    });
    passInput.value = draftPassphrase;

    const rememberCheckbox = el(doc, "input", {
      type: "checkbox",
      name: "rememberDevice",
      onChange: (evt) => {
        rememberDevice = Boolean(evt.target.checked);
      },
    });
    rememberCheckbox.checked = rememberDevice;

    const errorHost = el(doc, "div", { className: "unlock-error-slot" });
    const renderUnlockError = () => {
      if (unlockError) {
        errorHost.replaceChildren(
          el(doc, "p", {
            className: "unlock-error",
            dataset: { role: "unlock-error" },
            textContent: unlockError,
          })
        );
      } else {
        errorHost.replaceChildren();
      }
    };
    renderUnlockError();

    const form = el(
      doc,
      "form",
      {
        className: "unlock-form",
        onSubmit: async (evt) => {
          evt.preventDefault();
          const currentValue = passInput.value;
          const shouldRemember = Boolean(rememberCheckbox.checked);
          try {
            const envelope = vaultEnvelope || (await ensureEnvelope());
            const { payload, key } = await unlockVaultWithPassphrase(
              crypto,
              envelope,
              currentValue,
              shouldRemember
            );
            if (destroyed) return;
            if (shouldRemember) {
              await persistDerivedVaultKey(crypto, storage, key, envelope);
            } else {
              clearPersistedVaultKey(storage);
            }
            rawVaultPayload = payload;
            draftPassphrase = "";
            unlockError = "";
            mountUnlockedExperience({ useTransition: true });
          } catch {
            if (destroyed) return;
            rawVaultPayload = null;
            unlockError = "主密码校验未通过，密文包未被解密。请核对主密码后重试。";
            renderUnlockError();
          }
        },
      },
      [
        el(doc, "label", { className: "field-label" }, ["解锁主密码", passInput]),
        el(doc, "label", { className: "remember-row" }, [
          rememberCheckbox,
          "在这台受信任设备记住解锁密钥",
        ]),
        errorHost,
        el(doc, "button", {
          type: "submit",
          className: "btn btn-primary",
          textContent: "解锁晨读刊",
        }),
      ]
    );

    const unlockScreen = el(
      doc,
      "section",
      { className: "unlock-desk", dataset: { role: "unlock-screen" } },
      [
        el(doc, "h2", { className: "unlock-heading", textContent: "解锁私密文献库" }),
        el(doc, "p", {
          className: "unlock-lead",
          textContent: "所有文献索引与构思脉络报告均以 AES-256-GCM 密文存储，仅在本地内存中即时解密渲染。",
        }),
        form,
      ]
    );

    const shellEl = el(doc, "div", { className: "workbench-shell is-locked" }, [
      el(doc, "div", { className: "locked-topbar" }, [
        masthead,
        el(doc, "div", { className: "masthead-controls" }, [themeToggleBtn]),
      ]),
      unlockScreen,
    ]);

    lockedShell = { shellEl, themeToggleBtn, brandMarkEl };
    unlockedShell = null;
    root.replaceChildren(shellEl);
  }

  function mountUnlockedExperience({ useTransition = false } = {}) {
    if (destroyed || !rawVaultPayload) return;

    const resolved = resolveRouteAgainstVault(route, rawVaultPayload);
    activeBranch = resolved.branch;
    stateStore.setActiveBranch(activeBranch);
    route = resolved.canonicalHash;
    paperReturnRoute = formatWorkbenchRoute({ branch: activeBranch, kind: "daily" });
    hydrateInnovationFiltersFromRoute(route);
    hydrateInsightsStateFromRoute(route);
    if (typeof window !== "undefined" && window.location && window.location.hash !== route) {
      window.location.hash = route;
    }

    const applyMount = () => {
      lockedShell = null;
      if (!unlockedShell) {
        unlockedShell = buildUnlockedShell();
        root.replaceChildren(unlockedShell.shellEl);
      }
      pendingUnlockReveal = true;
      mountActiveView();
      syncShellChrome({ animateNav: false });
      shortcutController.attach();
      motionScope.track(triggerBrandMorph(unlockedShell.brandMarkEl, { win: getHostWindow() }));
      if (resolved.unknownBranchSlug) {
        showToast({
          message: `项目分支「${resolved.unknownBranchSlug}」不存在或已销毁，已切回主干。`,
          tone: "cobalt",
        });
      }
    };

    if (useTransition) {
      runViewTransition(doc, applyMount);
    } else {
      applyMount();
    }
  }

  function applyImportedState(rawJson) {
    stateStore.importBackupJson(rawJson);
    shortcutController.clearListFocus();
    syncShellChrome({ animateNav: false });
    if (rawVaultPayload && unlockedShell) {
      const handled = syncMountedViewStateInPlace(stateStore.getState(), { changeType: "bulk" });
      if (!handled) {
        mountActiveView();
      }
    }
  }

  function scheduleSearchInputFocus(viewKind, selector) {
    if (destroyed || activeViewKind !== viewKind || !activeViewRoot) return false;
    const targetInput = activeViewRoot.querySelector(selector);
    if (!targetInput) return false;

    const applyFocus = () => {
      pendingFocusRafId = null;
      if (destroyed || activeViewKind !== viewKind || !activeViewRoot) return;
      const liveInput = activeViewRoot.querySelector(selector);
      if (!liveInput) return;
      liveInput.focus?.();
    };

    const raf = doc?.defaultView?.requestAnimationFrame || globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      cancelPendingFocusRaf();
      pendingFocusRafId = raf(applyFocus);
    } else {
      applyFocus();
    }
    return true;
  }

  function focusContextualSearch() {
    if (!rawVaultPayload || destroyed) return;
    if (routeKind() === "deck") {
      scheduleSearchInputFocus("deck", '[data-role="deck-search-input"]');
      return;
    }
    focusInnovationSearch();
  }

  function focusInnovationSearch() {
    if (!rawVaultPayload || destroyed) return;
    if (
      routeKind() === "innovations" &&
      scheduleSearchInputFocus("innovations", '[data-role="innovation-search-input"]')
    ) {
      return;
    }
    pendingFocusInnovationSearch = true;
    navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "innovations" }));
  }

  function navigateTo(nextHash, { useTransition = true } = {}) {
    const previousRoute = route;
    const previousKind = routeKind();
    const previousBranch = activeBranch;
    const previousPath = previousRoute.split("?")[0];

    setBranchMenuOpen(false);

    if (!rawVaultPayload) {
      route = nextHash || "#/daily";
      hydrateInnovationFiltersFromRoute(route);
      hydrateInsightsStateFromRoute(route);
      if (typeof window !== "undefined" && window.location && window.location.hash !== route) {
        window.location.hash = route;
      }
      if (!lockedShell) renderLockedScreen();
      return;
    }

    const resolved = resolveRouteAgainstVault(nextHash || "#/daily", rawVaultPayload);
    const branchChanged = resolved.branch !== previousBranch;
    if (branchChanged) {
      activeBranch = resolved.branch;
      resetPerBranchTransientState(activeBranch);
    }

    route = resolved.canonicalHash;
    const nextKind = resolved.kind;
    if (nextKind === "paper" && previousKind !== "paper" && !branchChanged) {
      paperReturnRoute = formatWorkbenchRoute({
        branch: activeBranch,
        kind: PRIMARY_WORKBENCH_VIEW_BY_KIND[previousKind]?.kind || "daily",
      });
    }
    const pathChanged = route.split("?")[0] !== previousPath || branchChanged;
    hydrateInnovationFiltersFromRoute(route);
    hydrateInsightsStateFromRoute(route);
    if (typeof window !== "undefined" && window.location && window.location.hash !== route) {
      window.location.hash = route;
    }

    const applyNavigation = () => {
      if (!unlockedShell) {
        unlockedShell = buildUnlockedShell();
        root.replaceChildren(unlockedShell.shellEl);
      }
      mountActiveView();
      syncShellChrome({ animateNav: true });
      if (pathChanged) {
        shortcutController.onRouteChange();
      }
      if (pendingFocusInnovationSearch && activeViewKind === "innovations") {
        pendingFocusInnovationSearch = false;
        scheduleSearchInputFocus("innovations", '[data-role="innovation-search-input"]');
      }
      if (pathChanged && unlockedShell?.brandMarkEl) {
        motionScope.track(triggerBrandMorph(unlockedShell.brandMarkEl, { win: getHostWindow() }));
      }
      if (pathChanged) {
        const navWin = getHostWindow();
        if (typeof navWin?.scrollTo === "function") {
          navWin.scrollTo(0, 0);
        }
      }
      if (resolved.unknownBranchSlug) {
        showToast({
          message: `项目分支「${resolved.unknownBranchSlug}」不存在或已销毁，已切回主干。`,
          tone: "cobalt",
        });
      }
    };

    if (useTransition && pathChanged) {
      runViewTransition(doc, applyNavigation, { win: getHostWindow() });
    } else {
      applyNavigation();
    }
  }

  const shortcutController = createKeyboardShortcutController({
    doc,
    isUnlocked: () => Boolean(!destroyed && rawVaultPayload && unlockedShell),
    getRouteKind: () => routeKind(),
    getListCards: () => {
      if (!activeViewRoot) return [];
      if (activeViewKind === "daily") {
        return Array.from(activeViewRoot.querySelectorAll('[data-role="paper-card"]'));
      }
      if (activeViewKind === "deck") {
        return Array.from(activeViewRoot.querySelectorAll('[data-role="deck-card"]'));
      }
      return [];
    },
    getCurrentPaperId: () =>
      activeViewKind === "paper" ? activeViewRoot?.dataset?.paperId || "" : "",
    getOverlayHost: () => unlockedShell?.overlayRegionEl || null,
    isBranchMenuOpen: () => branchMenuOpen,
    closeBranchMenu: () => setBranchMenuOpen(false),
    actions: createSharedActions(),
  });

  const onDocumentClick = (evt) => {
    if (!branchMenuOpen || !unlockedShell?.branchSwitcher) return;
    if (!unlockedShell.branchSwitcher.rootEl.contains?.(evt.target)) {
      setBranchMenuOpen(false);
    }
  };

  const onWindowHashChange = () => {
    if (typeof window !== "undefined") {
      navigateTo(window.location.hash || "#/daily", { useTransition: true });
    }
  };

  const onWindowResize = () => {
    sidebarTooltipController.hide();
    if (branchMenuOpen) {
      setBranchMenuOpen(false);
    }
    if (unlockedShell) {
      syncShellChrome({ animateNav: false });
    }
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("hashchange", onWindowHashChange);
    window.addEventListener("resize", onWindowResize);
  }

  try {
    const envelope = await ensureEnvelope();
    if (storage?.getItem("paperradar.rememberedKey.v1")) {
      const restoredPayload = await tryUnlockWithPersistedKey(crypto, storage, envelope);
      if (!destroyed && restoredPayload) {
        rawVaultPayload = restoredPayload;
      }
    }
  } catch {
    // Fall back quietly to manual unlock screen if vault cannot be fetched yet
  }

  if (rawVaultPayload) {
    mountUnlockedExperience({ useTransition: false });
  } else {
    renderLockedScreen();
  }

  return {
    getRoute() {
      return route;
    },
    setRoute(nextHash) {
      navigateTo(nextHash || "#/daily");
    },
    toggleSidebar() {
      handleToggleSidebar();
      return stateStore.getState().sidebarCollapsed;
    },
    openInnovations(filters = {}) {
      innovationFilterState = {
        ...createEmptyInnovationFilters(),
        ...filters,
      };
      navigateTo(formatWorkbenchRoute({ branch: activeBranch, kind: "innovations" }));
    },
    openSynthesis(paperIds = []) {
      openSynthesisTable(paperIds);
    },
    exportStateJson() {
      return handleExportState();
    },
    importStateJson(rawJson) {
      applyImportedState(rawJson);
    },
    destroy() {
      destroyed = true;
      shortcutController.destroy();
      sidebarTooltipController.destroy();
      dismissToast({ immediate: true });
      cleanupActiveView();
      clearAllTimersAndAnimations();
      rawVaultPayload = null;
      unlockedShell = null;
      lockedShell = null;
      detachBranchMenuDismissListeners();
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("hashchange", onWindowHashChange);
        window.removeEventListener("resize", onWindowResize);
      }
      root.replaceChildren();
    },
  };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  const autoRoot = document.getElementById("app");
  if (autoRoot && !autoRoot.dataset.manualMount) {
    mountWorkbench({
      root: autoRoot,
      initialHash: window.location.hash || "#/daily",
    });
  }
}
