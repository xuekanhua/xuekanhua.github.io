import { el } from "./dom.js";
import { createSidebarIcon } from "./icons.js";
import { prefersReducedMotion } from "./motion.js";
import {
  DECK_PAGE_SIZES,
  DEFAULT_DECK_PAGE_SIZE,
  DEFAULT_LIST_PAGE_SIZE,
  LIST_PAGE_SIZES,
  normalizePageSize,
} from "./state.js";

export {
  DECK_PAGE_SIZES,
  DEFAULT_DECK_PAGE_SIZE,
  DEFAULT_LIST_PAGE_SIZE,
  LIST_PAGE_SIZES,
  normalizePageSize,
};

export function computePagination(
  items,
  { page = 1, pageSize = DEFAULT_LIST_PAGE_SIZE } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const totalItems = list.length;
  const safePageSize =
    Number.isInteger(Number(pageSize)) && Number(pageSize) > 0
      ? Number(pageSize)
      : DEFAULT_LIST_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const parsedPage = Number.parseInt(String(page ?? 1), 10);
  const currentPage = Number.isFinite(parsedPage)
    ? Math.max(1, Math.min(totalPages, parsedPage))
    : 1;

  if (totalItems === 0) {
    return {
      totalItems: 0,
      pageSize: safePageSize,
      totalPages: 1,
      currentPage: 1,
      startIndex: 0,
      endIndex: 0,
      startItem: 0,
      endItem: 0,
      pageItems: [],
      hasPrev: false,
      hasNext: false,
    };
  }

  const startIndex = (currentPage - 1) * safePageSize;
  const endIndex = Math.min(totalItems, startIndex + safePageSize);
  return {
    totalItems,
    pageSize: safePageSize,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
    startItem: startIndex + 1,
    endItem: endIndex,
    pageItems: list.slice(startIndex, endIndex),
    hasPrev: currentPage > 1,
    hasNext: currentPage < totalPages,
  };
}

export function buildPageWindow(currentPage, totalPages, { siblingCount = 1 } = {}) {
  const total = Math.max(1, Number.parseInt(String(totalPages ?? 1), 10) || 1);
  const current = Math.max(1, Math.min(total, Number.parseInt(String(currentPage ?? 1), 10) || 1));
  const siblings = Math.max(0, Number.parseInt(String(siblingCount ?? 1), 10) || 0);

  if (total <= 5 + siblings * 2) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }

  const leftSibling = Math.max(2, current - siblings);
  const rightSibling = Math.min(total - 1, current + siblings);
  const tokens = [1];

  if (leftSibling > 2) {
    if (leftSibling === 3) {
      tokens.push(2);
    } else {
      tokens.push("ellipsis");
    }
  }

  for (let p = leftSibling; p <= rightSibling; p += 1) {
    tokens.push(p);
  }

  if (rightSibling < total - 1) {
    if (rightSibling === total - 2) {
      tokens.push(total - 1);
    } else {
      tokens.push("ellipsis");
    }
  }

  tokens.push(total);
  return tokens;
}

export function findPageForItemId(
  items,
  targetId,
  {
    pageSize = DEFAULT_LIST_PAGE_SIZE,
    getId = (item) => item?.paper_id ?? item?.innovation_id ?? item?.id,
  } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const target = String(targetId || "").trim();
  if (!target || list.length === 0) return -1;

  const safePageSize =
    Number.isInteger(Number(pageSize)) && Number(pageSize) > 0
      ? Number(pageSize)
      : DEFAULT_LIST_PAGE_SIZE;

  const idx = list.findIndex((item) => String(getId(item) || "").trim() === target);
  if (idx < 0) return -1;
  return Math.floor(idx / safePageSize) + 1;
}

export function remapPageForSizeChange({
  currentPage = 1,
  oldPageSize = DEFAULT_LIST_PAGE_SIZE,
  newPageSize = DEFAULT_LIST_PAGE_SIZE,
  totalItems = 0,
} = {}) {
  const safeOld = Math.max(1, Number.parseInt(String(oldPageSize), 10) || DEFAULT_LIST_PAGE_SIZE);
  const safeNew = Math.max(1, Number.parseInt(String(newPageSize), 10) || DEFAULT_LIST_PAGE_SIZE);
  const safeCurrent = Math.max(1, Number.parseInt(String(currentPage), 10) || 1);
  const total = Math.max(0, Number.parseInt(String(totalItems), 10) || 0);
  if (total === 0) return 1;

  const firstVisibleIdx = Math.max(0, (safeCurrent - 1) * safeOld);
  const maxPage = Math.max(1, Math.ceil(total / safeNew));
  return Math.max(1, Math.min(maxPage, Math.floor(firstVisibleIdx / safeNew) + 1));
}

export function scrollContainerToTop(targetEl, { win = globalThis.window } = {}) {
  if (!targetEl || typeof targetEl.scrollIntoView !== "function") return;
  try {
    targetEl.scrollIntoView({
      behavior: prefersReducedMotion(win) ? "auto" : "smooth",
      block: "start",
    });
  } catch {
    // Ignore scroll errors in headless or detached contexts
  }
}

function buildSegmentedSizeControl({
  doc,
  scope,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
}) {
  const options =
    Array.isArray(pageSizeOptions) && pageSizeOptions.length > 0
      ? pageSizeOptions
      : LIST_PAGE_SIZES;

  return el(doc, "div", { className: "pagination-size-control" }, [
    el(doc, "span", { className: "pagination-size-label", textContent: "每页" }),
    el(
      doc,
      "div",
      {
        className: "pagination-size-group",
        role: "group",
        "aria-label": "每页显示数量",
        dataset: {
          role: "pagination-size-group",
          paginationScope: scope,
        },
      },
      options.map((size) => {
        const isActive = Number(size) === Number(pageSize);
        return el(doc, "button", {
          type: "button",
          className: isActive ? "pagination-size-btn is-active" : "pagination-size-btn",
          "aria-pressed": isActive ? "true" : "false",
          dataset: {
            action: "page-size",
            pageSize: String(size),
            paginationScope: scope,
          },
          textContent: String(size),
          onClick: () => {
            if (isActive) return;
            onPageSizeChange?.(size);
          },
        });
      })
    ),
  ]);
}

function buildNavButton({
  doc,
  action,
  scope,
  label,
  iconName,
  iconPosition = "start",
  compact = false,
  disabled = false,
  onClick,
}) {
  const chevron = createSidebarIcon(doc, iconName, {
    size: compact ? 14 : 15,
    className: "pagination-chevron-icon",
  });
  const children = compact
    ? [chevron]
    : iconPosition === "start"
      ? [chevron, el(doc, "span", { className: "pagination-nav-label", textContent: label })]
      : [el(doc, "span", { className: "pagination-nav-label", textContent: label }), chevron];

  return el(
    doc,
    "button",
    {
      type: "button",
      className: compact
        ? "pagination-nav-btn pagination-nav-btn-compact"
        : "pagination-nav-btn",
      "aria-label": label,
      disabled,
      dataset: {
        action,
        paginationScope: scope,
      },
      onClick: () => {
        if (disabled) return;
        onClick?.();
      },
    },
    children
  );
}

export function renderPaginationBar({
  doc,
  variant = "bottom",
  scope = "main",
  pagination,
  unitLabel = "条",
  pageSizeOptions = LIST_PAGE_SIZES,
  ariaLabel = "分页导航",
  onPageChange = null,
  onPageSizeChange = null,
}) {
  if (!doc || !pagination || pagination.totalItems <= 0) {
    return null;
  }

  const {
    totalItems,
    pageSize,
    totalPages,
    currentPage,
    startItem,
    endItem,
    hasPrev,
    hasNext,
  } = pagination;

  const emitPageChange = (targetPage) => {
    const clamped = Math.max(1, Math.min(totalPages, targetPage));
    if (clamped === currentPage) return;
    const direction = clamped > currentPage ? 1 : -1;
    onPageChange?.(clamped, { direction });
  };

  const sizeControl = buildSegmentedSizeControl({
    doc,
    scope,
    pageSize,
    pageSizeOptions,
    onPageSizeChange,
  });

  if (variant === "top") {
    const statusText = `第 ${currentPage} / ${totalPages} 页（共 ${totalItems} ${unitLabel}）`;
    const compactStepGroup =
      totalPages > 1
        ? el(doc, "div", { className: "pagination-compact-steps" }, [
            buildNavButton({
              doc,
              action: "page-prev",
              scope,
              label: "上一页",
              iconName: "chevron-left",
              compact: true,
              disabled: !hasPrev,
              onClick: () => emitPageChange(currentPage - 1),
            }),
            buildNavButton({
              doc,
              action: "page-next",
              scope,
              label: "下一页",
              iconName: "chevron-right",
              compact: true,
              disabled: !hasNext,
              onClick: () => emitPageChange(currentPage + 1),
            }),
          ])
        : null;

    return el(
      doc,
      "nav",
      {
        className: "pagination-bar pagination-bar-top",
        "aria-label": ariaLabel,
        dataset: {
          role: "pagination-bar",
          variant: "top",
          paginationScope: scope,
          currentPage: String(currentPage),
          totalPages: String(totalPages),
        },
      },
      [
        el(doc, "span", {
          className: "pagination-status",
          dataset: { role: "pagination-status" },
          textContent: statusText,
        }),
        el(doc, "div", { className: "pagination-top-controls" }, [
          compactStepGroup,
          sizeControl,
        ]),
      ]
    );
  }

  // Bottom full bar (3-zone layout)
  const rangeEl = el(doc, "p", {
    className: "pagination-range",
    dataset: { role: "pagination-range" },
    textContent: `显示 ${startItem}-${endItem} / 共 ${totalItems} ${unitLabel}`,
  });

  let centerCluster = null;
  let jumpForm = null;

  if (totalPages > 1) {
    const pageTokens = buildPageWindow(currentPage, totalPages);
    const pageButtons = pageTokens.map((token) => {
      if (token === "ellipsis") {
        return el(doc, "span", {
          className: "pagination-ellipsis",
          "aria-hidden": "true",
          textContent: "…",
        });
      }
      const isCurrent = token === currentPage;
      return el(doc, "button", {
        type: "button",
        className: isCurrent ? "pagination-page-btn is-current" : "pagination-page-btn",
        "aria-label": `第 ${token} 页`,
        "aria-current": isCurrent ? "page" : undefined,
        dataset: {
          action: "page-goto",
          page: String(token),
          paginationScope: scope,
        },
        textContent: String(token),
        onClick: () => emitPageChange(token),
      });
    });

    centerCluster = el(doc, "div", { className: "pagination-zone-center" }, [
      buildNavButton({
        doc,
        action: "page-prev",
        scope,
        label: "上一页",
        iconName: "chevron-left",
        iconPosition: "start",
        compact: false,
        disabled: !hasPrev,
        onClick: () => emitPageChange(currentPage - 1),
      }),
      el(doc, "div", { className: "pagination-pages" }, pageButtons),
      buildNavButton({
        doc,
        action: "page-next",
        scope,
        label: "下一页",
        iconName: "chevron-right",
        iconPosition: "end",
        compact: false,
        disabled: !hasNext,
        onClick: () => emitPageChange(currentPage + 1),
      }),
    ]);

    const submitJump = (inputEl) => {
      const raw = String(inputEl?.value ?? "").trim();
      if (!raw) return;
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed)) return;
      const target = Math.max(1, Math.min(totalPages, parsed));
      inputEl.value = "";
      emitPageChange(target);
    };

    const jumpInput = el(doc, "input", {
      type: "number",
      min: "1",
      max: String(totalPages),
      inputmode: "numeric",
      className: "pagination-jump-input",
      "aria-label": "跳转至指定页码",
      placeholder: String(currentPage),
      dataset: {
        role: "pagination-jump-input",
        paginationScope: scope,
      },
      onKeyDown: (evt) => {
        if (evt.key === "Enter") {
          evt.preventDefault?.();
          submitJump(jumpInput);
        }
      },
    });

    jumpForm = el(
      doc,
      "form",
      {
        className: "pagination-jump-form",
        dataset: {
          role: "pagination-jump-form",
          paginationScope: scope,
        },
        onSubmit: (evt) => {
          evt.preventDefault?.();
          submitJump(jumpInput);
        },
      },
      [
        el(doc, "span", { className: "pagination-jump-label", textContent: "跳至" }),
        jumpInput,
        el(doc, "button", {
          type: "submit",
          className: "pagination-jump-submit",
          dataset: {
            action: "page-jump-submit",
            paginationScope: scope,
          },
          textContent: "跳转",
        }),
      ]
    );
  }

  return el(
    doc,
    "nav",
    {
      className:
        totalPages > 1
          ? "pagination-bar pagination-bar-bottom"
          : "pagination-bar pagination-bar-bottom is-single-page",
      "aria-label": ariaLabel,
      dataset: {
        role: "pagination-bar",
        variant: "bottom",
        paginationScope: scope,
        currentPage: String(currentPage),
        totalPages: String(totalPages),
      },
    },
    [
      el(doc, "div", { className: "pagination-zone-start" }, [rangeEl]),
      centerCluster,
      el(doc, "div", { className: "pagination-zone-end" }, [jumpForm, sizeControl]),
    ]
  );
}

export function computeSteppedPage(pagination, delta) {
  if (!pagination || pagination.totalPages <= 1) return null;
  const step = Number(delta) >= 0 ? 1 : -1;
  const current = Math.max(1, Number.parseInt(String(pagination.currentPage ?? 1), 10) || 1);
  const targetPage = Math.max(1, Math.min(pagination.totalPages, current + step));
  if (targetPage === current) return null;
  return { page: targetPage, direction: step };
}

export function syncPaginationBars({
  doc,
  topHost = null,
  bottomHost = null,
  pagination,
  scope = "main",
  unitLabel = "条",
  pageSizeOptions = LIST_PAGE_SIZES,
  topAriaLabel = "顶部分页导航",
  bottomAriaLabel = "底部分页导航",
  onPageChange = null,
  onPageSizeChange = null,
}) {
  if (topHost) {
    const topBar = renderPaginationBar({
      doc,
      variant: "top",
      scope,
      pagination,
      unitLabel,
      pageSizeOptions,
      ariaLabel: topAriaLabel,
      onPageChange,
      onPageSizeChange,
    });
    if (topBar) {
      topHost.replaceChildren(topBar);
    } else {
      topHost.replaceChildren();
    }
  }

  if (bottomHost) {
    const bottomBar = renderPaginationBar({
      doc,
      variant: "bottom",
      scope,
      pagination,
      unitLabel,
      pageSizeOptions,
      ariaLabel: bottomAriaLabel,
      onPageChange,
      onPageSizeChange,
    });
    if (bottomBar) {
      bottomHost.replaceChildren(bottomBar);
    } else {
      bottomHost.replaceChildren();
    }
  }
}
