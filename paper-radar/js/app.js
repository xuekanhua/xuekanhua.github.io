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

const PAPER_RETURN_ROUTE_BY_KIND = Object.freeze({
  daily: "#/daily",
  deck: "#/deck",
  innovations: "#/innovations",
  insights: "#/insights",
});

const PAPER_RETURN_ORIGIN_BY_ROUTE = Object.freeze({
  "#/daily": "daily",
  "#/deck": "deck",
  "#/innovations": "innovations",
  "#/insights": "insights",
});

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
  let decryptedPayload = null;
  let unlockError = "";
  let draftPassphrase = "";
  let rememberDevice = false;
  let innovationFilterState = {
    ...createEmptyInnovationFilters(),
    ...(route.startsWith("#/innovations") ? parseInnovationRouteQuery(route) || {} : {}),
  };
  let insightsViewState = {
    ...createEmptyInsightsState(),
    ...(route.startsWith("#/insights") ? parseInsightsRouteQuery(route) || {} : {}),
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
      } catch {
        // Ignore cancellation errors during teardown
      }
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
      } catch {
        // Keep teardown resilient across view cleanups
      }
    }
  }

  function hydrateInnovationFiltersFromRoute(targetRoute) {
    if (!String(targetRoute || "").startsWith("#/innovations")) return;
    const parsed = parseInnovationRouteQuery(targetRoute);
    if (parsed) {
      innovationFilterState = {
        ...createEmptyInnovationFilters(),
        ...parsed,
      };
    }
  }

  function hydrateInsightsStateFromRoute(targetRoute) {
    if (!String(targetRoute || "").startsWith("#/insights")) return;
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
    if (route.startsWith("#/deck")) return "deck";
    if (route.startsWith("#/insights")) return "insights";
    if (route.startsWith("#/innovations")) return "innovations";
    if (route.startsWith("#/paper/")) return "paper";
    return "daily";
  }

  function getValidBasketPaperIds() {
    const known = new Set((decryptedPayload?.papers || []).map((p) => p.paper_id));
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
    const paper = (decryptedPayload?.papers || []).find((item) => item.paper_id === paperId);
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

  function lockVault() {
    shortcutController.detach();
    clearPersistedVaultKey(storage);
    sidebarTooltipController.hide();
    dismissToast({ immediate: true });
    cleanupActiveView();
    clearAllTimersAndAnimations();
    decryptedPayload = null;
    unlockedShell = null;
    draftPassphrase = "";
    rememberDevice = false;
    unlockError = "";
    dailyStatusFilter = "all";
    dailyPage = 1;
    deckState = createEmptyDeckState();
    innovationFilterState = createEmptyInnovationFilters();
    insightsViewState = createEmptyInsightsState();
    paperReturnRoute = "#/daily";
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
    navigateTo("#/insights");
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
    if (!handledInPlace && decryptedPayload) {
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
      onOpenPaper(paperId) {
        navigateTo(`#/paper/${encodeURIComponent(paperId)}`);
      },
      onBackToDaily() {
        navigateTo("#/daily");
      },
      onBackFromPaper() {
        navigateTo(paperReturnRoute || "#/daily");
      },
      onDrillInnovations(filters = {}) {
        innovationFilterState = {
          ...createEmptyInnovationFilters(),
          ...filters,
        };
        navigateTo("#/innovations");
      },
      onFocusInnovation(innovationId) {
        navigateTo(`#/innovations?focus=${encodeURIComponent(innovationId)}`);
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
    const kind = routeKind();

    if (kind === "deck") {
      element = renderPaperDeckView({
        doc,
        payload: decryptedPayload,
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
        payload: decryptedPayload,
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
        payload: decryptedPayload,
        filterState: innovationFilterState,
        onUpdateFilterState(nextState) {
          innovationFilterState = nextState;
        },
        readerState: stateStore.getState(),
        actions: sharedActions,
        ...shellHooks,
      });
    } else if (kind === "paper") {
      const rawId = route.slice("#/paper/".length).split("?")[0];
      const paperId = decodeURIComponent(rawId);
      element = renderPaperReportView({
        doc,
        payload: decryptedPayload,
        paperId,
        readerState: stateStore.getState(),
        returnOrigin: PAPER_RETURN_ORIGIN_BY_ROUTE[paperReturnRoute] || "daily",
        actions: sharedActions,
        ...shellHooks,
      });
    } else {
      element = renderDailyFeedView({
        doc,
        payload: decryptedPayload,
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

  function mountActiveView() {
    if (destroyed || !decryptedPayload || !unlockedShell) return;
    cleanupActiveView();
    const { kind, element, cleanups, syncHooks, mountHooks } = renderActiveRouteView();
    activeViewKind = kind;
    activeViewRoot = element;
    activeViewCleanups = cleanups;
    activeViewSyncHooks = syncHooks;
    unlockedShell.mainContainerEl.className = `app-main app-main-${kind}`;
    unlockedShell.mainContainerEl.replaceChildren(element);
    for (const onMount of mountHooks || []) {
      try {
        onMount();
      } catch {
        // Keep view mount resilient across animation/browser edge cases
      }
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
    unlockedShell.shellEl.classList.toggle("is-sidebar-collapsed", collapsed);
    unlockedShell.shellEl.dataset.sidebarCollapsed = String(collapsed);
    if (collapsed && !isMobileViewport()) {
      unlockedShell.homeLink.setAttribute("tabindex", "-1");
    } else {
      unlockedShell.homeLink.removeAttribute("tabindex");
    }

    syncSidebarControlMetadata(currentState);

    const isDaily = route === "" || route === "#" || route.startsWith("#/daily");
    const isDeck = route.startsWith("#/deck");
    const isInnovations = route.startsWith("#/innovations");
    const isInsights = route.startsWith("#/insights");

    const tabEntries = [
      [unlockedShell.navTabs.daily, isDaily],
      [unlockedShell.navTabs.deck, isDeck],
      [unlockedShell.navTabs.innovations, isInnovations],
      [unlockedShell.navTabs.insights, isInsights],
    ];

    let activeTab = null;
    for (const [tabEl, active] of tabEntries) {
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
          navigateTo("#/daily");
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

    const buildPrimaryNavTab = ({ href, action, shortLabel, label, icon }) =>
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
            navigateTo(href);
          },
        },
        [
          el(doc, "span", { className: "sidebar-item-icon", "aria-hidden": "true" }, [
            createSidebarIcon(doc, icon),
          ]),
          el(doc, "span", { className: "sidebar-item-label", textContent: label }),
        ]
      );

    const dailyTab = buildPrimaryNavTab({
      href: "#/daily",
      action: "nav-daily",
      shortLabel: "刊",
      label: "晨读刊流",
      icon: "daily",
    });

    const deckTab = buildPrimaryNavTab({
      href: "#/deck",
      action: "nav-deck",
      shortLabel: "览",
      label: "文献速览墙",
      icon: "deck",
    });

    const innovationsTab = buildPrimaryNavTab({
      href: "#/innovations",
      action: "nav-innovations",
      shortLabel: "点",
      label: "原子创新点检索",
      icon: "innovations",
    });

    const insightsTab = buildPrimaryNavTab({
      href: "#/insights",
      action: "nav-insights",
      shortLabel: "察",
      label: "规律洞察与对比",
      icon: "insights",
    });

    const primaryNavEl = el(
      doc,
      "nav",
      {
        className: "primary-view-nav",
        "aria-label": "核心工作台视图切换",
        dataset: { role: "primary-nav" },
      },
      [navIndicatorEl, dailyTab, deckTab, innovationsTab, insightsTab]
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
      dailyTab,
      deckTab,
      innovationsTab,
      insightsTab,
      basketCountBtn,
      exportBtn,
      importBtn,
      themeToggleBtn,
      lockBtn,
      shortcutHelpBtn,
    ]) {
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
      [masthead, primaryNavEl, controlsEl]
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
      primaryNavEl,
      navIndicatorEl,
      navTabs: {
        daily: dailyTab,
        deck: deckTab,
        innovations: innovationsTab,
        insights: insightsTab,
      },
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
            decryptedPayload = payload;
            draftPassphrase = "";
            unlockError = "";
            mountUnlockedExperience({ useTransition: true });
          } catch {
            if (destroyed) return;
            decryptedPayload = null;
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
    if (destroyed || !decryptedPayload) return;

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
    if (decryptedPayload && unlockedShell) {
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
    if (!decryptedPayload || destroyed) return;
    if (routeKind() === "deck") {
      scheduleSearchInputFocus("deck", '[data-role="deck-search-input"]');
      return;
    }
    focusInnovationSearch();
  }

  function focusInnovationSearch() {
    if (!decryptedPayload || destroyed) return;
    if (
      routeKind() === "innovations" &&
      scheduleSearchInputFocus("innovations", '[data-role="innovation-search-input"]')
    ) {
      return;
    }
    pendingFocusInnovationSearch = true;
    navigateTo("#/innovations");
  }

  function navigateTo(nextHash, { useTransition = true } = {}) {
    const previousRoute = route;
    const previousKind = routeKind();
    const previousPath = previousRoute.split("?")[0];
    route = nextHash || "#/daily";
    const nextKind = routeKind();
    if (nextKind === "paper" && previousKind !== "paper") {
      paperReturnRoute = PAPER_RETURN_ROUTE_BY_KIND[previousKind] || "#/daily";
    }
    const pathChanged = route.split("?")[0] !== previousPath;
    hydrateInnovationFiltersFromRoute(route);
    hydrateInsightsStateFromRoute(route);
    if (typeof window !== "undefined" && window.location && window.location.hash !== route) {
      window.location.hash = route;
    }

    if (!decryptedPayload) {
      if (!lockedShell) renderLockedScreen();
      return;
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
    };

    if (useTransition && pathChanged) {
      runViewTransition(doc, applyNavigation, { win: getHostWindow() });
    } else {
      applyNavigation();
    }
  }

  const shortcutController = createKeyboardShortcutController({
    doc,
    isUnlocked: () => Boolean(!destroyed && decryptedPayload && unlockedShell),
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
    actions: createSharedActions(),
  });

  const onWindowHashChange = () => {
    if (typeof window !== "undefined") {
      navigateTo(window.location.hash || "#/daily", { useTransition: true });
    }
  };

  const onWindowResize = () => {
    sidebarTooltipController.hide();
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
        decryptedPayload = restoredPayload;
      }
    }
  } catch {
    // Fall back quietly to manual unlock screen if vault cannot be fetched yet
  }

  if (decryptedPayload) {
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
      navigateTo("#/innovations");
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
      decryptedPayload = null;
      unlockedShell = null;
      lockedShell = null;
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
