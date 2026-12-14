import { el } from "./dom.js";
import {
  animateElement,
  animateExit,
  canAnimateExit,
  createMotionScope,
  prefersReducedMotion,
} from "./motion.js";

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const INTERACTIVE_ENTER_TAGS = new Set(["BUTTON", "A", "SUMMARY"]);

const SHORTCUT_GROUPS = [
  {
    title: "晨读刊流",
    items: [
      { keys: ["J", "K"], description: "上下移动聚焦文献卡片" },
      { keys: ["Enter"], description: "打开当前聚焦论文的构思脉络报告" },
      { keys: ["R"], description: "原地切换当前卡片已读状态" },
      { keys: ["S"], description: "原地切换当前卡片收藏状态" },
      { keys: ["C"], description: "原地加入或移出对比篮" },
    ],
  },
  {
    title: "文献速览墙",
    items: [
      { keys: ["J", "K"], description: "在当前可见小卡间移动焦点" },
      { keys: ["Enter"], description: "打开当前聚焦小卡的构思脉络报告" },
      { keys: ["R"], description: "原地切换当前小卡已读状态" },
      { keys: ["S"], description: "原地切换当前小卡收藏状态" },
      { keys: ["C"], description: "原地加入或移出对比篮" },
      { keys: ["/"], description: "直接聚焦本页关键词搜索框" },
    ],
  },
  {
    title: "构思脉络报告",
    items: [
      { keys: ["R"], description: "原地切换当前论文已读状态" },
      { keys: ["S"], description: "原地切换当前论文收藏状态" },
      { keys: ["C"], description: "原地加入或移出对比篮" },
      { keys: ["Esc"], description: "返回来源视图（晨读刊流 / 速览墙 / 创新点 / 洞察）" },
    ],
  },
  {
    title: "全局导航",
    items: [
      { keys: ["←", "→"], description: "在分页列表与对比表中切换上一页 / 下一页" },
      { keys: ["["], description: "折叠或展开左侧栏专注模式" },
      { keys: ["/"], description: "速览墙聚焦本页搜索，其余页面跳转创新点检索" },
      { keys: ["?"], description: "呼出或关闭快捷键参考浮层" },
      { keys: ["Esc"], description: "优先关闭当前浮层" },
    ],
  },
];

function isEditableElement(node) {
  if (!node || node.nodeType !== 1) return false;
  if (EDITABLE_TAGS.has(node.tagName)) return true;
  if (node.isContentEditable === true) return true;
  const ceAttr = node.getAttribute?.("contenteditable");
  if (ceAttr === "" || ceAttr === "true") return true;
  if (typeof node.closest === "function") {
    if (node.closest('input, textarea, select, [contenteditable="true"]')) {
      return true;
    }
  }
  return false;
}

function isInteractiveEnterTarget(node, focusedCard) {
  if (!node || node.nodeType !== 1) return false;
  if (node === focusedCard) return false;
  if (INTERACTIVE_ENTER_TAGS.has(node.tagName)) return true;
  if (node.getAttribute?.("role") === "button") return true;
  if (typeof node.closest === "function") {
    const ancestor = node.closest('button, a, summary, [role="button"]');
    if (ancestor && ancestor !== focusedCard) return true;
  }
  return false;
}

function stripCardFocus(cardEl) {
  if (!cardEl) return;
  cardEl.classList?.remove?.("is-kbd-focused");
  cardEl.removeAttribute?.("data-kbd-focused");
}

function applyCardFocus(cardEl, win) {
  if (!cardEl) return;
  cardEl.classList?.add?.("is-kbd-focused");
  cardEl.dataset.kbdFocused = "true";
  if (typeof cardEl.scrollIntoView === "function") {
    cardEl.scrollIntoView({
      block: "nearest",
      behavior: prefersReducedMotion(win) ? "auto" : "smooth",
    });
  }
}

function buildShortcutHelpModal(doc, { onClose }) {
  const closeBtn = el(doc, "button", {
    type: "button",
    className: "shortcut-close-btn",
    "aria-label": "关闭快捷键帮助",
    dataset: { action: "close-shortcut-help" },
    textContent: "×",
    onClick: () => onClose(),
  });

  const groupNodes = SHORTCUT_GROUPS.map((group) =>
    el(doc, "section", { className: "shortcut-group" }, [
      el(doc, "h3", { className: "shortcut-group-title", textContent: group.title }),
      el(
        doc,
        "dl",
        { className: "shortcut-list" },
        group.items.map((item) => {
          const keyChildren = [];
          item.keys.forEach((keyLabel, index) => {
            if (index > 0) {
              keyChildren.push(el(doc, "span", { className: "kbd-sep", textContent: "/" }));
            }
            keyChildren.push(el(doc, "kbd", { className: "kbd-cap", textContent: keyLabel }));
          });
          return el(doc, "div", { className: "shortcut-row" }, [
            el(doc, "dt", { className: "shortcut-keys" }, keyChildren),
            el(doc, "dd", { className: "shortcut-desc", textContent: item.description }),
          ]);
        })
      ),
    ])
  );

  const dialogEl = el(
    doc,
    "div",
    {
      className: "shortcut-dialog",
      dataset: { role: "shortcut-help-dialog" },
    },
    [
      el(doc, "header", { className: "shortcut-dialog-header" }, [
        el(doc, "div", { className: "shortcut-dialog-heading-group" }, [
          el(doc, "h2", {
            id: "shortcut-help-title",
            className: "shortcut-dialog-title",
            textContent: "键盘快捷键",
          }),
          el(doc, "p", {
            className: "shortcut-dialog-subtitle",
            textContent: "在非输入焦点且无系统修饰键时安静生效，按 Esc 或点击空白处收起",
          }),
        ]),
        closeBtn,
      ]),
      el(doc, "div", { className: "shortcut-groups-grid" }, groupNodes),
    ]
  );

  const overlayEl = el(
    doc,
    "div",
    {
      className: "shortcut-overlay",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "shortcut-help-title",
      dataset: { role: "shortcut-help-modal" },
      onClick: (evt) => {
        if (evt.target === overlayEl) {
          onClose();
        }
      },
    },
    [dialogEl]
  );

  return { overlayEl, dialogEl, closeBtn };
}

export function createKeyboardShortcutController({
  doc,
  win = globalThis.window,
  isUnlocked,
  getRouteKind,
  getDailyCards,
  getListCards,
  getCurrentPaperId,
  getOverlayHost,
  isBranchMenuOpen = null,
  closeBranchMenu = null,
  actions,
}) {
  const resolveCardList = () => Array.from((getListCards || getDailyCards)?.() || []);
  let attached = false;
  let focusedPaperId = null;
  let focusedCardEl = null;
  let helpModalEl = null;
  let closingModalEl = null;
  const motionScope = createMotionScope();

  function clearListFocus() {
    if (focusedCardEl) {
      stripCardFocus(focusedCardEl);
    }
    const cards = resolveCardList();
    for (const card of cards) {
      if (card.classList?.contains?.("is-kbd-focused") || card.hasAttribute?.("data-kbd-focused")) {
        stripCardFocus(card);
      }
    }
    focusedPaperId = null;
    focusedCardEl = null;
  }

  function resolveActiveListCard() {
    const cards = resolveCardList();
    if (!focusedPaperId) {
      return { cards, activeCard: null, activeIndex: -1 };
    }
    const activeIndex = cards.findIndex((card) => card.dataset?.paperId === focusedPaperId);
    if (activeIndex < 0) {
      clearListFocus();
      return { cards, activeCard: null, activeIndex: -1 };
    }
    const activeCard = cards[activeIndex];
    if (focusedCardEl && focusedCardEl !== activeCard) {
      stripCardFocus(focusedCardEl);
    }
    focusedCardEl = activeCard;
    return { cards, activeCard, activeIndex };
  }

  function blurStaleInteractiveFocus(targetCard) {
    const active = doc?.activeElement;
    if (!active || active === doc?.body || active === doc?.documentElement || active === targetCard) {
      return;
    }
    if (isInteractiveEnterTarget(active, targetCard)) {
      active.blur?.();
    }
  }

  function moveListFocus(delta) {
    const { cards, activeIndex } = resolveActiveListCard();
    if (cards.length === 0) {
      clearListFocus();
      return;
    }
    const nextIndex =
      activeIndex < 0
        ? 0
        : Math.max(0, Math.min(cards.length - 1, activeIndex + delta));

    const nextCard = cards[nextIndex];
    if (focusedCardEl && focusedCardEl !== nextCard) {
      stripCardFocus(focusedCardEl);
    }
    focusedCardEl = nextCard;
    focusedPaperId = nextCard.dataset?.paperId || null;
    blurStaleInteractiveFocus(nextCard);
    applyCardFocus(nextCard, win);
  }

  function isHelpModalOpen() {
    return Boolean(helpModalEl && helpModalEl.parentNode);
  }

  function closeHelpModal({ immediate = false } = {}) {
    motionScope.cancelAll();
    const host = getOverlayHost?.();
    if (closingModalEl) {
      closingModalEl.remove?.();
      closingModalEl = null;
    }

    const modalToClose = helpModalEl;
    helpModalEl = null;

    if (!modalToClose) {
      if (host) {
        const stale = host.querySelector?.('[data-role="shortcut-help-modal"]');
        if (stale) {
          stale.remove?.();
        }
      }
      return;
    }

    if (immediate || !canAnimateExit(win)) {
      modalToClose.remove?.();
      if (host) {
        const stale = host.querySelector?.('[data-role="shortcut-help-modal"]');
        if (stale) {
          stale.remove?.();
        }
      }
      return;
    }

    closingModalEl = modalToClose;
    const dialogEl = modalToClose.querySelector?.('[data-role="shortcut-help-dialog"]');
    if (dialogEl) {
      motionScope.track(
        animateElement(
          dialogEl,
          {
            opacity: [1, 0],
            transform: ["translateY(0px) scale(1)", "translateY(8px) scale(0.98)"],
          },
          { duration: 150, fill: "forwards", win }
        )
      );
    }
    motionScope.track(
      animateExit(
        modalToClose,
        { opacity: [1, 0] },
        {
          duration: 150,
          win,
          onComplete() {
            if (closingModalEl === modalToClose) {
              closingModalEl = null;
            }
            modalToClose.remove?.();
          },
        }
      )
    );
  }

  function openHelpModal() {
    if (!isUnlocked?.()) return;
    const host = getOverlayHost?.();
    if (!host) return;
    closeHelpModal({ immediate: true });

    const { overlayEl, dialogEl } = buildShortcutHelpModal(doc, {
      onClose: () => closeHelpModal(),
    });
    helpModalEl = overlayEl;
    host.replaceChildren(overlayEl);

    motionScope.track(
      animateElement(
        overlayEl,
        { opacity: [0, 1] },
        { duration: 160, win }
      )
    );
    motionScope.track(
      animateElement(
        dialogEl,
        {
          opacity: [0, 1],
          transform: ["translateY(8px) scale(0.98)", "translateY(0px) scale(1)"],
        },
        { duration: 220, win }
      )
    );
  }

  function toggleHelpModal() {
    if (isHelpModalOpen()) {
      closeHelpModal();
    } else {
      openHelpModal();
    }
  }

  function dispatchPaperTriageShortcut(lowerKey, paperId, evt) {
    if (!paperId) return false;
    if (lowerKey === "r") {
      evt.preventDefault?.();
      actions.onToggleRead?.(paperId);
      return true;
    }
    if (lowerKey === "s") {
      evt.preventDefault?.();
      actions.onToggleStar?.(paperId);
      return true;
    }
    if (lowerKey === "c") {
      evt.preventDefault?.();
      actions.onToggleBasket?.(paperId);
      return true;
    }
    return false;
  }

  function onKeyDown(evt) {
    if (!evt || !isUnlocked?.()) return;
    if (evt.isComposing) return;
    if (evt.metaKey || evt.ctrlKey || evt.altKey) return;

    const rawKey = String(evt.key || "");

    if (rawKey === "Escape" && isHelpModalOpen()) {
      evt.preventDefault?.();
      closeHelpModal();
      return;
    }

    if (rawKey === "Escape" && isBranchMenuOpen?.()) {
      evt.preventDefault?.();
      closeBranchMenu?.();
      return;
    }

    const activeEl =
      doc?.activeElement && doc.activeElement.isConnected === false ? null : doc?.activeElement;
    if (isEditableElement(evt.target) || isEditableElement(activeEl)) {
      return;
    }

    if (rawKey === "?") {
      evt.preventDefault?.();
      toggleHelpModal();
      return;
    }

    if (isHelpModalOpen()) {
      return;
    }

    if (rawKey === "[") {
      evt.preventDefault?.();
      actions.onToggleSidebar?.();
      return;
    }

    if (rawKey === "/") {
      evt.preventDefault?.();
      evt.stopPropagation?.();
      (actions.onFocusSearch || actions.onFocusInnovationSearch)?.();
      return;
    }

    const lowerKey = rawKey.toLowerCase();
    const kind = getRouteKind?.() || "daily";

    if (rawKey === "ArrowLeft" || rawKey === "ArrowRight") {
      if (evt.shiftKey) return;
      if (kind === "daily" || kind === "deck" || kind === "innovations" || kind === "insights") {
        const delta = rawKey === "ArrowRight" ? 1 : -1;
        if (typeof actions?.onStepPage === "function" && actions.onStepPage(delta) === true) {
          evt.preventDefault?.();
          clearListFocus();
        }
      }
      return;
    }

    if (kind === "daily" || kind === "deck") {
      if (lowerKey === "j") {
        evt.preventDefault?.();
        moveListFocus(1);
        return;
      }
      if (lowerKey === "k") {
        evt.preventDefault?.();
        moveListFocus(-1);
        return;
      }
      if (rawKey === "Enter") {
        const { activeCard } = resolveActiveListCard();
        if (!activeCard) return;
        if (
          isInteractiveEnterTarget(doc?.activeElement, activeCard) ||
          isInteractiveEnterTarget(evt.target, activeCard)
        ) {
          return;
        }
        const pid = activeCard.dataset?.paperId;
        if (pid) {
          evt.preventDefault?.();
          actions.onOpenPaper?.(pid);
        }
        return;
      }
      if (lowerKey === "r" || lowerKey === "s" || lowerKey === "c") {
        const { activeCard } = resolveActiveListCard();
        if (dispatchPaperTriageShortcut(lowerKey, activeCard?.dataset?.paperId, evt)) {
          resolveActiveListCard();
        }
      }
      return;
    }

    if (kind === "paper") {
      if (rawKey === "Escape") {
        evt.preventDefault?.();
        (actions.onBackFromPaper || actions.onBackToDaily)?.();
        return;
      }
      if (lowerKey === "r" || lowerKey === "s" || lowerKey === "c") {
        dispatchPaperTriageShortcut(lowerKey, getCurrentPaperId?.(), evt);
      }
    }
  }

  function attach() {
    if (attached || typeof doc?.addEventListener !== "function") return;
    doc.addEventListener("keydown", onKeyDown);
    attached = true;
  }

  function detach() {
    if (attached && typeof doc?.removeEventListener === "function") {
      doc.removeEventListener("keydown", onKeyDown);
    }
    attached = false;
    closeHelpModal({ immediate: true });
    clearListFocus();
  }

  function onRouteChange() {
    clearListFocus();
  }

  return {
    attach,
    detach,
    openHelpModal,
    closeHelpModal,
    toggleHelpModal,
    isHelpModalOpen,
    onRouteChange,
    clearListFocus,
    syncListFocus: resolveActiveListCard,
    destroy: detach,
  };
}
