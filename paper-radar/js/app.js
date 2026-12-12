import {
  clearPersistedVaultKey,
  persistDerivedVaultKey,
  tryUnlockWithPersistedKey,
  unlockVaultWithPassphrase,
} from "./crypto.js";
import { el } from "./dom.js";
import { createReaderStateStore } from "./state.js";
import { renderDailyFeedView } from "./views/daily.js";
import {
  createEmptyInnovationFilters,
  parseInnovationRouteQuery,
  renderInnovationsView,
} from "./views/innovations.js";
import {
  createEmptyInsightsState,
  parseInsightsRouteQuery,
  renderInsightsView,
} from "./views/insights.js";
import { renderPaperReportView } from "./views/paper.js";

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
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

export async function mountWorkbench({
  root,
  fetchVault = defaultFetchVault,
  crypto = globalThis.crypto,
  storage = globalThis.localStorage,
  initialHash = "#/daily",
  onExportState = null,
} = {}) {
  if (!root) {
    throw new Error("mountWorkbench requires a target root element.");
  }

  const doc = root.ownerDocument || globalThis.document;
  const stateStore = createReaderStateStore(storage);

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
      insightsViewState = {
        ...insightsViewState,
        ...parsed,
      };
    }
  }

  function syncDocumentTheme() {
    const theme = stateStore.getState().theme;
    if (doc?.documentElement) {
      doc.documentElement.setAttribute("data-theme", theme);
    }
  }

  async function ensureEnvelope() {
    if (!vaultEnvelope) {
      vaultEnvelope = await fetchVault();
    }
    return vaultEnvelope;
  }

  function lockVault() {
    clearPersistedVaultKey(storage);
    decryptedPayload = null;
    draftPassphrase = "";
    rememberDevice = false;
    unlockError = "";
    render();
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

  function renderControls() {
    const currentState = stateStore.getState();
    const controls = [];

    if (decryptedPayload) {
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
            stateStore.importBackupJson(rawJson);
            syncDocumentTheme();
            render();
          } catch {
            // Keep existing valid state intact if imported JSON is invalid
          }
        },
      });

      controls.push(
        el(doc, "button", {
          type: "button",
          className: "btn btn-active-basket",
          dataset: { role: "basket-count", action: "open-basket-synthesis" },
          title: "一键展开对比篮文献的多篇横向对比表",
          textContent: `对比篮 ${currentState.contrastBasketIds.length}`,
          onClick: () => openSynthesisTable(currentState.contrastBasketIds),
        }),
        el(doc, "button", {
          type: "button",
          className: "btn",
          dataset: { action: "export-state" },
          textContent: "导出本地记录",
          onClick: () => handleExportState(),
        }),
        el(doc, "button", {
          type: "button",
          className: "btn",
          dataset: { action: "import-state" },
          textContent: "导入本地记录",
          onClick: () => fileInput.click(),
        }),
        fileInput
      );
    }

    controls.push(
      el(doc, "button", {
        type: "button",
        className: "btn",
        dataset: { action: "toggle-theme" },
        textContent: currentState.theme === "light" ? "切换深色" : "切换浅色",
        onClick: () => {
          stateStore.toggleTheme();
          syncDocumentTheme();
          render();
        },
      })
    );

    if (decryptedPayload) {
      controls.push(
        el(doc, "button", {
          type: "button",
          className: "btn",
          dataset: { action: "lock-vault" },
          textContent: "锁定工作台",
          onClick: () => lockVault(),
        })
      );
    }

    return el(doc, "div", { className: "masthead-controls" }, controls);
  }

  function renderMasthead() {
    return el(doc, "header", { className: "masthead" }, [
      el(doc, "h1", { className: "masthead-title" }, [
        el(doc, "a", {
          href: "#/daily",
          className: "masthead-home-link",
          dataset: { action: "go-home" },
          onClick: (evt) => {
            evt.preventDefault();
            navigateTo("#/daily");
          },
        }, [
          el(doc, "span", { className: "brand-mark", "aria-hidden": "true", textContent: "✻" }),
          "PaperRadar",
        ]),
      ]),
      el(doc, "p", { className: "masthead-subtitle", textContent: "私密学术晨读与创新脉络工作台" }),
    ]);
  }

  function routeKind() {
    if (route.startsWith("#/insights")) return "insights";
    if (route.startsWith("#/innovations")) return "innovations";
    if (route.startsWith("#/paper/")) return "paper";
    return "daily";
  }

  function renderPrimaryNav() {
    if (!decryptedPayload) return null;
    const isDaily = route === "" || route === "#" || route.startsWith("#/daily");
    const isInnovations = route.startsWith("#/innovations");
    const isInsights = route.startsWith("#/insights");

    return el(
      doc,
      "nav",
      {
        className: "primary-view-nav",
        "aria-label": "核心工作台视图切换",
        dataset: { role: "primary-nav" },
      },
      [
        el(doc, "a", {
          href: "#/daily",
          className: isDaily ? "view-tab is-active" : "view-tab",
          "aria-current": isDaily ? "page" : undefined,
          dataset: { action: "nav-daily" },
          textContent: "晨读刊流",
          onClick: (evt) => {
            evt.preventDefault();
            navigateTo("#/daily");
          },
        }),
        el(doc, "a", {
          href: "#/innovations",
          className: isInnovations ? "view-tab is-active" : "view-tab",
          "aria-current": isInnovations ? "page" : undefined,
          dataset: { action: "nav-innovations" },
          textContent: "原子创新点检索",
          onClick: (evt) => {
            evt.preventDefault();
            navigateTo("#/innovations");
          },
        }),
        el(doc, "a", {
          href: "#/insights",
          className: isInsights ? "view-tab is-active" : "view-tab",
          "aria-current": isInsights ? "page" : undefined,
          dataset: { action: "nav-insights" },
          textContent: "规律洞察与对比",
          onClick: (evt) => {
            evt.preventDefault();
            navigateTo("#/insights");
          },
        }),
      ]
    );
  }

  function renderUnlockScreen() {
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
            render();
          } catch {
            if (destroyed) return;
            decryptedPayload = null;
            unlockError = "主密码校验未通过，密文包未被解密。请核对主密码后重试。";
            render();
          }
        },
      },
      [
        el(doc, "label", { className: "field-label" }, ["解锁主密码", passInput]),
        el(doc, "label", { className: "remember-row" }, [
          rememberCheckbox,
          "在这台受信任设备记住解锁密钥",
        ]),
        unlockError
          ? el(doc, "p", {
              className: "unlock-error",
              dataset: { role: "unlock-error" },
              textContent: unlockError,
            })
          : null,
        el(doc, "button", {
          type: "submit",
          className: "btn btn-primary",
          textContent: "解锁晨读刊",
        }),
      ]
    );

    return el(doc, "section", { className: "unlock-desk", dataset: { role: "unlock-screen" } }, [
      el(doc, "h2", { className: "unlock-heading", textContent: "解锁私密文献库" }),
      el(doc, "p", {
        className: "unlock-lead",
        textContent: "所有文献索引与构思脉络报告均以 AES-256-GCM 密文存储，仅在本地内存中即时解密渲染。",
      }),
      form,
    ]);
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
    };
    navigateTo("#/insights");
  }

  function navigateTo(nextHash) {
    const previousPath = route.split("?")[0];
    route = nextHash || "#/daily";
    const pathChanged = route.split("?")[0] !== previousPath;
    hydrateInnovationFiltersFromRoute(route);
    hydrateInsightsStateFromRoute(route);
    if (typeof window !== "undefined" && window.location && window.location.hash !== route) {
      window.location.hash = route;
    }
    render();
    if (pathChanged && typeof window !== "undefined" && typeof window.scrollTo === "function") {
      window.scrollTo(0, 0);
    }
  }

  function renderActiveRoute() {
    const sharedActions = {
      onToggleDomain(domainId) {
        stateStore.toggleDomain(domainId);
        render();
      },
      onClearDomains() {
        stateStore.clearDomains();
        render();
      },
      onToggleRead(paperId) {
        stateStore.toggleRead(paperId);
        render();
      },
      onToggleStar(paperId) {
        stateStore.toggleStar(paperId);
        render();
      },
      onToggleBasket(paperId) {
        stateStore.toggleBasket(paperId);
        render();
      },
      onOpenPaper(paperId) {
        navigateTo(`#/paper/${encodeURIComponent(paperId)}`);
      },
      onBackToDaily() {
        navigateTo("#/daily");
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
    };

    if (route.startsWith("#/insights")) {
      return renderInsightsView({
        doc,
        payload: decryptedPayload,
        insightsState: insightsViewState,
        onUpdateInsightsState(nextState) {
          insightsViewState = nextState;
        },
        readerState: stateStore.getState(),
        actions: sharedActions,
      });
    }

    if (route.startsWith("#/innovations")) {
      return renderInnovationsView({
        doc,
        payload: decryptedPayload,
        filterState: innovationFilterState,
        onUpdateFilterState(nextState) {
          innovationFilterState = nextState;
        },
        actions: sharedActions,
      });
    }

    if (route.startsWith("#/paper/")) {
      const rawId = route.slice("#/paper/".length).split("?")[0];
      const paperId = decodeURIComponent(rawId);
      return renderPaperReportView({
        doc,
        payload: decryptedPayload,
        paperId,
        readerState: stateStore.getState(),
        actions: sharedActions,
      });
    }

    return renderDailyFeedView({
      doc,
      payload: decryptedPayload,
      readerState: stateStore.getState(),
      actions: sharedActions,
    });
  }

  function render() {
    if (destroyed) return;
    syncDocumentTheme();

    const shell = decryptedPayload
      ? el(doc, "div", { className: "workbench-shell" }, [
          el(doc, "aside", { className: "app-sidebar" }, [
            renderMasthead(),
            renderPrimaryNav(),
            renderControls(),
          ]),
          el(doc, "div", { className: `app-main app-main-${routeKind()}` }, [renderActiveRoute()]),
        ])
      : el(doc, "div", { className: "workbench-shell is-locked" }, [
          el(doc, "div", { className: "locked-topbar" }, [renderMasthead(), renderControls()]),
          renderUnlockScreen(),
        ]);

    root.replaceChildren(shell);
  }

  const onWindowHashChange = () => {
    if (typeof window !== "undefined") {
      route = window.location.hash || "#/daily";
      hydrateInnovationFiltersFromRoute(route);
      hydrateInsightsStateFromRoute(route);
      render();
    }
  };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("hashchange", onWindowHashChange);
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

  render();

  return {
    getRoute() {
      return route;
    },
    setRoute(nextHash) {
      navigateTo(nextHash || "#/daily");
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
      stateStore.importBackupJson(rawJson);
      syncDocumentTheme();
      render();
    },
    destroy() {
      destroyed = true;
      decryptedPayload = null;
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("hashchange", onWindowHashChange);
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
