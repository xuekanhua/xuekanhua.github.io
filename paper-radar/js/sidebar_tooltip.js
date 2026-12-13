import { el } from "./dom.js";

const DEFAULT_TOOLTIP_DELAY_MS = 110;
const TOOLTIP_OFFSET_X_PX = 10;
const TOOLTIP_EDGE_CLAMP_PX = 20;

export function createSidebarTooltipController({
  doc,
  getWindow = () => doc?.defaultView || (typeof window !== "undefined" ? window : null),
  getTooltipEl,
  getSidebarEl = () => null,
  isSidebarCollapsed,
  isMobileViewport = () => false,
  delayMs = DEFAULT_TOOLTIP_DELAY_MS,
}) {
  let destroyed = false;
  let showTimer = null;
  let pendingTarget = null;
  let activeTarget = null;
  let pointerFocusTarget = null;

  function clearShowTimer() {
    if (!showTimer) return;
    clearTimeout(showTimer);
    showTimer = null;
  }

  function canShow(target) {
    if (destroyed || !getTooltipEl?.() || !target) return false;
    if (isMobileViewport?.()) return false;
    const label = target.dataset?.tooltipLabel;
    if (!label) return false;
    if (target.dataset?.tooltipAlways === "true") return true;
    return Boolean(isSidebarCollapsed?.());
  }

  function position(target) {
    const tooltipEl = getTooltipEl?.();
    if (!tooltipEl || !target) return;
    const targetRect = target.getBoundingClientRect?.() || { top: 0, right: 0, height: 0 };
    const sidebarRect = getSidebarEl?.()?.getBoundingClientRect?.() || null;
    const anchorRight =
      sidebarRect && sidebarRect.width > 0
        ? Math.max(targetRect.right || 0, sidebarRect.right || 0)
        : targetRect.right || 0;
    const left = Math.round(anchorRight + TOOLTIP_OFFSET_X_PX);
    let top = Math.round((targetRect.top || 0) + (targetRect.height || 0) / 2);
    const win = getWindow?.();
    if (typeof win?.innerHeight === "number" && win.innerHeight > 0) {
      const minTop = TOOLTIP_EDGE_CLAMP_PX;
      const maxTop = Math.max(minTop, win.innerHeight - TOOLTIP_EDGE_CLAMP_PX);
      top = Math.min(maxTop, Math.max(minTop, top));
    }
    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
  }

  function renderContent(target) {
    const tooltipEl = getTooltipEl?.();
    if (!tooltipEl || !target) return;
    const label = target.dataset?.tooltipLabel || "";
    const kbd = target.dataset?.tooltipKbd || "";
    const children = [
      el(doc, "span", {
        className: "sidebar-tooltip-label",
        dataset: { role: "sidebar-tooltip-label" },
        textContent: label,
      }),
    ];
    if (kbd) {
      children.push(
        el(doc, "kbd", {
          className: "kbd-cap kbd-cap-subtle sidebar-tooltip-kbd",
          dataset: { role: "sidebar-tooltip-kbd" },
          textContent: kbd,
        })
      );
    }
    tooltipEl.replaceChildren(...children);
    tooltipEl.dataset.targetAction = target.dataset?.action || "";
  }

  function hide(onlyForTarget = null) {
    if (onlyForTarget && activeTarget !== onlyForTarget && pendingTarget !== onlyForTarget) {
      return;
    }
    clearShowTimer();
    pendingTarget = null;
    if (activeTarget) {
      activeTarget.removeAttribute("aria-describedby");
      activeTarget = null;
    }
    const tooltipEl = getTooltipEl?.();
    if (!tooltipEl) return;
    tooltipEl.classList.remove("is-visible");
    tooltipEl.dataset.visible = "false";
    tooltipEl.setAttribute("aria-hidden", "true");
    delete tooltipEl.dataset.targetAction;
  }

  function show(target) {
    if (!canShow(target)) {
      hide();
      return;
    }
    clearShowTimer();
    pendingTarget = null;
    if (activeTarget && activeTarget !== target) {
      activeTarget.removeAttribute("aria-describedby");
    }
    activeTarget = target;
    const tooltipEl = getTooltipEl();
    renderContent(target);
    position(target);
    tooltipEl.classList.add("is-visible");
    tooltipEl.dataset.visible = "true";
    tooltipEl.setAttribute("aria-hidden", "false");
    if (tooltipEl.id) {
      target.setAttribute("aria-describedby", tooltipEl.id);
    }
  }

  function schedule(target) {
    clearShowTimer();
    if (!canShow(target)) {
      pendingTarget = null;
      return;
    }
    pendingTarget = target;
    const resolvedDelay = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;
    if (resolvedDelay === 0) {
      pendingTarget = null;
      show(target);
      return;
    }
    showTimer = setTimeout(() => {
      showTimer = null;
      if (destroyed || pendingTarget !== target) return;
      pendingTarget = null;
      show(target);
    }, resolvedDelay);
    showTimer?.unref?.();
  }

  function refresh() {
    if (!activeTarget) return;
    if (!canShow(activeTarget)) {
      hide();
      return;
    }
    renderContent(activeTarget);
    position(activeTarget);
  }

  function bindTrigger(target) {
    if (!target) return;
    const onPointerDown = () => {
      hide(target);
      pointerFocusTarget = target;
    };
    target.addEventListener("pointerdown", onPointerDown);
    target.addEventListener("mousedown", onPointerDown);
    target.addEventListener("mouseenter", () => schedule(target));
    target.addEventListener("mouseleave", () => hide(target));
    target.addEventListener("focus", () => {
      if (pointerFocusTarget === target) {
        pointerFocusTarget = null;
        return;
      }
      show(target);
    });
    target.addEventListener("blur", () => {
      if (pointerFocusTarget === target) {
        pointerFocusTarget = null;
      }
      hide(target);
    });
    target.addEventListener("click", () => {
      if (pointerFocusTarget === target) {
        pointerFocusTarget = null;
      }
      hide();
    });
  }

  function destroy() {
    destroyed = true;
    pointerFocusTarget = null;
    hide();
  }

  return {
    bindTrigger,
    show,
    schedule,
    hide,
    refresh,
    destroy,
  };
}
