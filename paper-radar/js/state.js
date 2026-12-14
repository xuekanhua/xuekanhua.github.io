const READER_STATE_KEY = "paperradar.readerState.v1";
const MAIN_BRANCH_KEY = "main";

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

function normalizeBranchKey(rawBranch) {
  const trimmed = String(rawBranch || "").trim();
  return trimmed || MAIN_BRANCH_KEY;
}

function createEmptyBranchBucket() {
  return {
    readPaperIds: [],
    starredPaperIds: [],
    contrastBasketIds: [],
  };
}

function sanitizeBranchBucket(rawBucket) {
  if (!rawBucket || typeof rawBucket !== "object") {
    return createEmptyBranchBucket();
  }
  return {
    readPaperIds: uniqueStrings(rawBucket.readPaperIds),
    starredPaperIds: uniqueStrings(rawBucket.starredPaperIds),
    contrastBasketIds: uniqueStrings(rawBucket.contrastBasketIds),
  };
}

function parseBranchesPayload(parsed) {
  if (parsed?.branches && typeof parsed.branches === "object" && !Array.isArray(parsed.branches)) {
    const nextBranches = {
      [MAIN_BRANCH_KEY]: createEmptyBranchBucket(),
    };
    for (const [rawSlug, rawBucket] of Object.entries(parsed.branches)) {
      const slug = normalizeBranchKey(rawSlug);
      nextBranches[slug] = sanitizeBranchBucket(rawBucket);
    }
    return nextBranches;
  }
  return {
    [MAIN_BRANCH_KEY]: sanitizeBranchBucket(parsed),
  };
}

function cloneBranchesMap(branches) {
  const cloned = {};
  for (const [slug, bucket] of Object.entries(branches || {})) {
    cloned[slug] = {
      readPaperIds: [...(bucket?.readPaperIds || [])],
      starredPaperIds: [...(bucket?.starredPaperIds || [])],
      contrastBasketIds: [...(bucket?.contrastBasketIds || [])],
    };
  }
  return cloned;
}

export function createReaderStateStore(storage) {
  let state = {
    schemaVersion: 1,
    theme: "light",
    sidebarCollapsed: false,
    listPageSize: DEFAULT_LIST_PAGE_SIZE,
    deckPageSize: DEFAULT_DECK_PAGE_SIZE,
    branches: {
      [MAIN_BRANCH_KEY]: createEmptyBranchBucket(),
    },
  };
  let activeBranch = MAIN_BRANCH_KEY;
  let selectedDomains = [];

  function ensureBranchBucket(slug = activeBranch) {
    const key = normalizeBranchKey(slug);
    if (!state.branches[key]) {
      state.branches[key] = createEmptyBranchBucket();
    }
    return state.branches[key];
  }

  let migratedLegacy = false;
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
        const hadBranches = Boolean(
          parsed.branches && typeof parsed.branches === "object" && !Array.isArray(parsed.branches)
        );
        state.branches = parseBranchesPayload(parsed);
        if (!hadBranches) {
          migratedLegacy = true;
        }
      }
    } catch {
      // keep clean defaults if local storage was malformed
    }
  }

  function persist() {
    storage?.setItem(READER_STATE_KEY, JSON.stringify(state));
  }

  if (migratedLegacy) {
    persist();
  }

  return {
    getActiveBranch() {
      return activeBranch;
    },
    setActiveBranch(nextBranch) {
      activeBranch = normalizeBranchKey(nextBranch);
      ensureBranchBucket(activeBranch);
      selectedDomains = [];
      return activeBranch;
    },
    getState() {
      const bucket = ensureBranchBucket(activeBranch);
      return {
        activeBranch,
        theme: state.theme,
        sidebarCollapsed: state.sidebarCollapsed,
        listPageSize: state.listPageSize,
        deckPageSize: state.deckPageSize,
        readPaperIds: [...bucket.readPaperIds],
        starredPaperIds: [...bucket.starredPaperIds],
        contrastBasketIds: [...bucket.contrastBasketIds],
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
      const bucket = ensureBranchBucket(activeBranch);
      bucket.readPaperIds = toggleInList(bucket.readPaperIds, paperId);
      persist();
    },
    toggleStar(paperId) {
      const bucket = ensureBranchBucket(activeBranch);
      bucket.starredPaperIds = toggleInList(bucket.starredPaperIds, paperId);
      persist();
    },
    toggleBasket(paperId) {
      const bucket = ensureBranchBucket(activeBranch);
      bucket.contrastBasketIds = toggleInList(bucket.contrastBasketIds, paperId);
      persist();
    },
    toggleDomain(domainId) {
      selectedDomains = toggleInList(selectedDomains, domainId);
    },
    clearDomains() {
      selectedDomains = [];
    },
    exportBackupJson() {
      const mainBucket = ensureBranchBucket(MAIN_BRANCH_KEY);
      return JSON.stringify(
        {
          schemaVersion: 1,
          theme: state.theme,
          sidebarCollapsed: state.sidebarCollapsed,
          listPageSize: state.listPageSize,
          deckPageSize: state.deckPageSize,
          readPaperIds: [...mainBucket.readPaperIds],
          starredPaperIds: [...mainBucket.starredPaperIds],
          contrastBasketIds: [...mainBucket.contrastBasketIds],
          branches: cloneBranchesMap(state.branches),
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
      state.branches = parseBranchesPayload(parsed);
      ensureBranchBucket(activeBranch);
      persist();
      return this.getState();
    },
  };
}
