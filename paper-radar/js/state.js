const READER_STATE_KEY = "paperradar.readerState.v1";

export const LIST_PAGE_SIZES = Object.freeze([10, 20, 50]);
export const DEFAULT_LIST_PAGE_SIZE = 10;
export const DECK_PAGE_SIZES = Object.freeze([12, 24, 36]);
export const DEFAULT_DECK_PAGE_SIZE = 12;

export function normalizePageSize(
  rawSize,
  allowedSizes = LIST_PAGE_SIZES,
  fallback = DEFAULT_LIST_PAGE_SIZE
) {
  const parsed = Number(rawSize);
  if (Number.isInteger(parsed) && Array.isArray(allowedSizes) && allowedSizes.includes(parsed)) {
    return parsed;
  }
  return fallback;
}

function uniqueStrings(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const str = String(raw || "").trim();
    if (str && !seen.has(str)) {
      seen.add(str);
      out.push(str);
    }
  }
  return out;
}

function toggleInList(list, id) {
  const target = String(id || "").trim();
  if (!target) return list;
  if (list.includes(target)) {
    return list.filter((item) => item !== target);
  }
  return [...list, target];
}

export function createReaderStateStore(storage) {
  let state = {
    theme: "light",
    sidebarCollapsed: false,
    listPageSize: DEFAULT_LIST_PAGE_SIZE,
    deckPageSize: DEFAULT_DECK_PAGE_SIZE,
    readPaperIds: [],
    starredPaperIds: [],
    contrastBasketIds: [],
  };
  let selectedDomains = [];

  const raw = storage?.getItem(READER_STATE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        if (parsed.theme === "light" || parsed.theme === "dark") {
          state.theme = parsed.theme;
        }
        if (typeof parsed.sidebarCollapsed === "boolean") {
          state.sidebarCollapsed = parsed.sidebarCollapsed;
        }
        state.listPageSize = normalizePageSize(
          parsed.listPageSize,
          LIST_PAGE_SIZES,
          DEFAULT_LIST_PAGE_SIZE
        );
        state.deckPageSize = normalizePageSize(
          parsed.deckPageSize,
          DECK_PAGE_SIZES,
          DEFAULT_DECK_PAGE_SIZE
        );
        state.readPaperIds = uniqueStrings(parsed.readPaperIds);
        state.starredPaperIds = uniqueStrings(parsed.starredPaperIds);
        state.contrastBasketIds = uniqueStrings(parsed.contrastBasketIds);
      }
    } catch {
      // keep clean defaults if local storage was malformed
    }
  }

  function persist() {
    storage?.setItem(READER_STATE_KEY, JSON.stringify(state));
  }

  return {
    getState() {
      return {
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
        listPageSize: state.listPageSize,
        deckPageSize: state.deckPageSize,
        readPaperIds: [...state.readPaperIds],
        starredPaperIds: [...state.starredPaperIds],
        contrastBasketIds: [...state.contrastBasketIds],
        selectedDomains: [...selectedDomains],
      };
    },
    toggleTheme() {
      state.theme = state.theme === "light" ? "dark" : "light";
      persist();
      return state.theme;
    },
    toggleSidebarCollapsed() {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      persist();
      return state.sidebarCollapsed;
    },
    setSidebarCollapsed(nextCollapsed) {
      state.sidebarCollapsed = Boolean(nextCollapsed);
      persist();
      return state.sidebarCollapsed;
    },
    setListPageSize(nextSize) {
      state.listPageSize = normalizePageSize(
        nextSize,
        LIST_PAGE_SIZES,
        DEFAULT_LIST_PAGE_SIZE
      );
      persist();
      return state.listPageSize;
    },
    setDeckPageSize(nextSize) {
      state.deckPageSize = normalizePageSize(
        nextSize,
        DECK_PAGE_SIZES,
        DEFAULT_DECK_PAGE_SIZE
      );
      persist();
      return state.deckPageSize;
    },
    toggleRead(paperId) {
      state.readPaperIds = toggleInList(state.readPaperIds, paperId);
      persist();
    },
    toggleStar(paperId) {
      state.starredPaperIds = toggleInList(state.starredPaperIds, paperId);
      persist();
    },
    toggleBasket(paperId) {
      state.contrastBasketIds = toggleInList(state.contrastBasketIds, paperId);
      persist();
    },
    toggleDomain(domainId) {
      selectedDomains = toggleInList(selectedDomains, domainId);
    },
    clearDomains() {
      selectedDomains = [];
    },
    exportBackupJson() {
      return JSON.stringify(
        {
          schemaVersion: 1,
          theme: state.theme,
          sidebarCollapsed: state.sidebarCollapsed,
          listPageSize: state.listPageSize,
          deckPageSize: state.deckPageSize,
          readPaperIds: [...state.readPaperIds],
          starredPaperIds: [...state.starredPaperIds],
          contrastBasketIds: [...state.contrastBasketIds],
        },
        null,
        2
      );
    },
    importBackupJson(rawJsonText) {
      const parsed = JSON.parse(String(rawJsonText || ""));
      if (!parsed || typeof parsed !== "object") {
        throw new Error("无效的本地状态 JSON 文件。");
      }
      if (parsed.theme === "light" || parsed.theme === "dark") {
        state.theme = parsed.theme;
      }
      if (typeof parsed.sidebarCollapsed === "boolean") {
        state.sidebarCollapsed = parsed.sidebarCollapsed;
      }
      state.listPageSize = normalizePageSize(
        parsed.listPageSize,
        LIST_PAGE_SIZES,
        DEFAULT_LIST_PAGE_SIZE
      );
      state.deckPageSize = normalizePageSize(
        parsed.deckPageSize,
        DECK_PAGE_SIZES,
        DEFAULT_DECK_PAGE_SIZE
      );
      state.readPaperIds = uniqueStrings(parsed.readPaperIds);
      state.starredPaperIds = uniqueStrings(parsed.starredPaperIds);
      state.contrastBasketIds = uniqueStrings(parsed.contrastBasketIds);
      persist();
      return this.getState();
    },
  };
}
