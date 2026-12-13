export const MOTION_CDN_URL = "https://cdn.jsdelivr.net/npm/motion@12.23.24/+esm";

export const MOTION_CURVES = Object.freeze({
  decelerate: "cubic-bezier(0.22, 1, 0.36, 1)",
  tactile: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  springFallback: "cubic-bezier(0.34, 1.4, 0.64, 1)",
});

export const MOTION_SPRINGS = Object.freeze({
  snappy: Object.freeze({ type: "spring", stiffness: 460, damping: 34, mass: 0.9 }),
  indicator: Object.freeze({ type: "spring", stiffness: 420, damping: 32, mass: 0.85 }),
  gentle: Object.freeze({ type: "spring", stiffness: 280, damping: 28, mass: 1 }),
  pop: Object.freeze({ type: "spring", stiffness: 520, damping: 24, mass: 0.75 }),
});

const NOOP_HANDLE = Object.freeze({
  finished: Promise.resolve(),
  cancel() {},
});

let loadedMotionModule = null;
let loadPromise = null;
const activeIndicatorAnimations = new WeakMap();

export function createMotionScope() {
  const handles = new Set();

  return {
    track(handle) {
      if (!handle || typeof handle.cancel !== "function") return handle;
      handles.add(handle);
      handle.finished?.finally?.(() => {
        handles.delete(handle);
      });
      return handle;
    },
    cancel(handle) {
      if (!handle) return;
      handles.delete(handle);
      try {
        handle.cancel?.();
      } catch {
        // Ignore cancellation errors on detached nodes
      }
    },
    cancelAll() {
      for (const handle of Array.from(handles)) {
        try {
          handle.cancel();
        } catch {
          // Ignore cancellation errors on detached nodes
        }
      }
      handles.clear();
    },
    get size() {
      return handles.size;
    },
  };
}

export function prefersReducedMotion(win = globalThis.window) {
  try {
    if (win && typeof win.matchMedia === "function") {
      return Boolean(win.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
    }
  } catch {
    // Ignore restricted matchMedia environments
  }
  return false;
}

export function getMotionEngineStatus() {
  if (loadedMotionModule && typeof loadedMotionModule.animate === "function") {
    return "motion";
  }
  if (typeof Element !== "undefined" && typeof Element.prototype?.animate === "function") {
    return "waapi";
  }
  return "css";
}

export function resetMotionLibrary() {
  loadedMotionModule = null;
  loadPromise = null;
}

export function preloadMotionLibrary(importer = null) {
  if (loadedMotionModule) {
    return Promise.resolve(loadedMotionModule);
  }
  if (loadPromise) {
    return loadPromise;
  }

  const isBrowser =
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    !globalThis.__PAPERRADAR_DISABLE_MOTION_CDN__;

  if (!importer && !isBrowser) {
    return Promise.resolve(null);
  }

  const doImport =
    typeof importer === "function"
      ? importer
      : () => import(/* @vite-ignore */ MOTION_CDN_URL);

  loadPromise = Promise.resolve()
    .then(() => doImport())
    .then((mod) => {
      if (mod && typeof mod.animate === "function") {
        loadedMotionModule = mod;
        return loadedMotionModule;
      }
      return null;
    })
    .catch(() => null);

  return loadPromise;
}

export function normalizeMotionEasing(easing) {
  if (
    Array.isArray(easing) &&
    easing.length === 4 &&
    easing.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    return easing;
  }
  if (typeof easing !== "string") return undefined;
  const trimmed = easing.trim();
  if (!trimmed) return undefined;
  const bezierMatch = /^cubic-bezier\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\s*\)$/i.exec(
    trimmed
  );
  if (bezierMatch) {
    const nums = bezierMatch.slice(1, 5).map((token) => Number.parseFloat(token));
    if (nums.every((n) => Number.isFinite(n))) {
      return nums;
    }
  }
  return trimmed;
}

export function canAnimateExit(win = globalThis.window) {
  if (prefersReducedMotion(win)) return false;
  if (loadedMotionModule && typeof loadedMotionModule.animate === "function") {
    return true;
  }
  return typeof Element !== "undefined" && typeof Element.prototype?.animate === "function";
}

export function runViewTransition(doc, updateFn, { win = globalThis.window } = {}) {
  if (typeof updateFn !== "function") {
    return { finished: Promise.resolve(), usedViewTransition: false };
  }
  if (prefersReducedMotion(win) || typeof doc?.startViewTransition !== "function") {
    updateFn();
    return { finished: Promise.resolve(), usedViewTransition: false };
  }

  let callbackInvoked = false;
  try {
    const transition = doc.startViewTransition(() => {
      callbackInvoked = true;
      updateFn();
    });
    const finished =
      transition && transition.finished && typeof transition.finished.then === "function"
        ? transition.finished.catch(() => {})
        : Promise.resolve();
    return { finished, usedViewTransition: true };
  } catch {
    if (!callbackInvoked) {
      updateFn();
    }
    return { finished: Promise.resolve(), usedViewTransition: false };
  }
}

export function animateElement(
  element,
  keyframes,
  {
    duration = 220,
    delay = 0,
    easing = MOTION_CURVES.decelerate,
    spring = null,
    fill = "none",
    win = globalThis.window,
  } = {}
) {
  if (!element || !keyframes || prefersReducedMotion(win)) {
    return NOOP_HANDLE;
  }

  if (loadedMotionModule && typeof loadedMotionModule.animate === "function") {
    try {
      const normalizedEase = normalizeMotionEasing(easing);
      const motionOpts = spring
        ? { ...spring, delay: delay / 1000 }
        : {
            duration: duration / 1000,
            delay: delay / 1000,
            ...(normalizedEase !== undefined ? { ease: normalizedEase } : {}),
          };
      const controls = loadedMotionModule.animate(element, keyframes, motionOpts);
      return {
        finished: controls?.finished ? Promise.resolve(controls.finished).catch(() => {}) : Promise.resolve(),
        cancel() {
          try {
            controls?.stop?.();
            controls?.cancel?.();
          } catch {
            // Ignore cancellation errors on detached nodes
          }
        },
      };
    } catch {
      // Fall through cleanly to WAAPI
    }
  }

  if (typeof element.animate === "function") {
    try {
      const anim = element.animate(keyframes, {
        duration,
        delay,
        easing: spring ? MOTION_CURVES.springFallback : easing,
        fill,
      });
      return {
        finished: anim?.finished ? Promise.resolve(anim.finished).catch(() => {}) : Promise.resolve(),
        cancel() {
          try {
            anim?.cancel?.();
          } catch {
            // Ignore cancellation errors
          }
        },
      };
    } catch {
      return NOOP_HANDLE;
    }
  }

  return NOOP_HANDLE;
}

export function animateExit(
  element,
  keyframes,
  {
    duration = 170,
    easing = MOTION_CURVES.decelerate,
    win = globalThis.window,
    onComplete = null,
    immediate = false,
  } = {}
) {
  if (immediate || !element || !keyframes || !canAnimateExit(win)) {
    onComplete?.();
    return NOOP_HANDLE;
  }

  let settled = false;
  let cancelled = false;
  const animHandle = animateElement(element, keyframes, {
    duration,
    easing,
    fill: "forwards",
    win,
  });

  const finished = Promise.resolve(animHandle.finished)
    .catch(() => {})
    .then(() => {
      if (cancelled || settled) return;
      settled = true;
      onComplete?.();
    });

  return {
    finished,
    cancel() {
      if (cancelled || settled) return;
      cancelled = true;
      animHandle.cancel();
    },
  };
}

export function animateSpring(element, keyframes, options = {}) {
  return animateElement(element, keyframes, {
    duration: 280,
    spring: options.spring || MOTION_SPRINGS.snappy,
    ...options,
  });
}

export function animatePop(element, { scale = 1.08, duration = 240, win = globalThis.window } = {}) {
  return animateSpring(
    element,
    {
      transform: ["scale(1)", `scale(${scale})`, "scale(1)"],
    },
    {
      duration,
      spring: MOTION_SPRINGS.pop,
      win,
    }
  );
}

export function animatePageTransition(
  containerEl,
  { direction = 1, duration = 220, distancePx = 10, win = globalThis.window } = {}
) {
  if (!containerEl || prefersReducedMotion(win)) {
    return NOOP_HANDLE;
  }

  let fromTransform = "translateY(6px)";
  let toTransform = "translateY(0px)";
  if (direction > 0) {
    fromTransform = `translateX(${distancePx}px)`;
    toTransform = "translateX(0px)";
  } else if (direction < 0) {
    fromTransform = `translateX(${-distancePx}px)`;
    toTransform = "translateX(0px)";
  }

  return animateElement(
    containerEl,
    {
      opacity: [0, 1],
      transform: [fromTransform, toTransform],
    },
    {
      duration,
      easing: MOTION_CURVES.decelerate,
      win,
    }
  );
}

export function animateStagger(
  elements,
  keyframes = { opacity: [0, 1], transform: ["translateY(8px)", "translateY(0px)"] },
  { stepMs = 36, maxStaggerItems = 8, duration = 240, win = globalThis.window } = {}
) {
  const list = Array.from(elements || []).filter(Boolean);
  if (list.length === 0 || prefersReducedMotion(win)) {
    return NOOP_HANDLE;
  }

  const handles = list.slice(0, maxStaggerItems).map((node, index) =>
    animateElement(node, keyframes, {
      duration,
      delay: index * stepMs,
      easing: MOTION_CURVES.decelerate,
      win,
    })
  );

  return {
    finished: Promise.all(handles.map((h) => h.finished)).then(() => {}),
    cancel() {
      for (const handle of handles) {
        handle.cancel();
      }
    },
  };
}

export function computeReadingProgress(doc, win = globalThis.window) {
  const docEl = doc?.documentElement;
  const scrollTop =
    (typeof win?.scrollY === "number" ? win.scrollY : null) ??
    (typeof win?.pageYOffset === "number" ? win.pageYOffset : null) ??
    (typeof docEl?.scrollTop === "number" ? docEl.scrollTop : 0);
  const scrollHeight = typeof docEl?.scrollHeight === "number" ? docEl.scrollHeight : 0;
  const viewportHeight =
    (typeof win?.innerHeight === "number" ? win.innerHeight : null) ??
    (typeof docEl?.clientHeight === "number" ? docEl.clientHeight : 0);
  const maxScrollable = scrollHeight - viewportHeight;
  if (!Number.isFinite(maxScrollable) || maxScrollable <= 0) {
    return 0;
  }
  const raw = scrollTop / maxScrollable;
  if (!Number.isFinite(raw)) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(1, raw));
  return Math.round(clamped * 10000) / 10000;
}

export function bindScrollProgress(
  progressBarEl,
  { win = globalThis.window, doc = progressBarEl?.ownerDocument || globalThis.document, onUpdate = null } = {}
) {
  if (!progressBarEl) {
    return NOOP_HANDLE;
  }

  if (
    loadedMotionModule &&
    typeof loadedMotionModule.scroll === "function" &&
    typeof loadedMotionModule.animate === "function" &&
    !prefersReducedMotion(win)
  ) {
    try {
      const animControls = loadedMotionModule.animate(
        progressBarEl,
        { transform: ["scaleX(0)", "scaleX(1)"] },
        { ease: "linear" }
      );
      const stopScroll = loadedMotionModule.scroll(animControls);
      let cancelled = false;
      return {
        mode: "motion-scroll",
        finished: Promise.resolve(),
        cancel() {
          if (cancelled) return;
          cancelled = true;
          try {
            if (typeof stopScroll === "function") {
              stopScroll();
            } else {
              stopScroll?.cancel?.();
              stopScroll?.stop?.();
            }
          } catch {
            // Ignore scroll stop errors on teardown
          }
          try {
            animControls?.stop?.();
            animControls?.cancel?.();
          } catch {
            // Ignore animation stop errors on teardown
          }
        },
      };
    } catch {
      // Fall through cleanly to listener-based scroll progress
    }
  }

  const update = () => {
    const progress = computeReadingProgress(doc, win);
    if (progressBarEl.style) {
      progressBarEl.style.transform = `scaleX(${progress})`;
    }
    if (progressBarEl.dataset) {
      progressBarEl.dataset.progress = String(progress);
    }
    onUpdate?.(progress);
  };

  const scrollTarget =
    win && typeof win.addEventListener === "function"
      ? win
      : typeof doc?.addEventListener === "function"
        ? doc
        : null;

  if (scrollTarget) {
    scrollTarget.addEventListener("scroll", update, { passive: true });
    scrollTarget.addEventListener("resize", update, { passive: true });
  }

  update();

  let cancelled = false;
  return {
    mode: "listener",
    finished: Promise.resolve(),
    cancel() {
      if (cancelled) return;
      cancelled = true;
      if (scrollTarget && typeof scrollTarget.removeEventListener === "function") {
        scrollTarget.removeEventListener("scroll", update);
        scrollTarget.removeEventListener("resize", update);
      }
    },
  };
}

export function moveSpringIndicator(
  indicatorEl,
  targetEl,
  containerEl,
  { win = globalThis.window, immediate = false } = {}
) {
  if (!indicatorEl) return NOOP_HANDLE;

  const existingHandle = activeIndicatorAnimations.get(indicatorEl);
  if (existingHandle) {
    activeIndicatorAnimations.delete(indicatorEl);
    try {
      existingHandle.cancel?.();
    } catch {
      // Ignore cancellation errors on detached nodes
    }
  }

  if (!targetEl) {
    if (indicatorEl.style) {
      indicatorEl.style.transform = "";
    }
    indicatorEl.dataset.visible = "false";
    indicatorEl.dataset.activeAction = "";
    indicatorEl.classList?.remove?.("is-visible");
    return NOOP_HANDLE;
  }

  indicatorEl.dataset.visible = "true";
  indicatorEl.dataset.activeAction = targetEl.dataset?.action || "";
  indicatorEl.classList?.add?.("is-visible");

  if (
    typeof targetEl.getBoundingClientRect !== "function" ||
    typeof containerEl?.getBoundingClientRect !== "function"
  ) {
    return NOOP_HANDLE;
  }

  const containerRect = containerEl.getBoundingClientRect();
  const targetRect = targetEl.getBoundingClientRect();
  if (!targetRect || (targetRect.width === 0 && targetRect.height === 0)) {
    return NOOP_HANDLE;
  }

  const x = Math.round((targetRect.left - containerRect.left) * 10) / 10;
  const y = Math.round((targetRect.top - containerRect.top) * 10) / 10;
  const w = Math.round(targetRect.width * 10) / 10;
  const h = Math.round(targetRect.height * 10) / 10;

  const prevX = Number.parseFloat(indicatorEl.dataset.indicatorX || "");
  const prevY = Number.parseFloat(indicatorEl.dataset.indicatorY || "");

  indicatorEl.style?.setProperty?.("--indicator-x", `${x}px`);
  indicatorEl.style?.setProperty?.("--indicator-y", `${y}px`);
  indicatorEl.style?.setProperty?.("--indicator-w", `${w}px`);
  indicatorEl.style?.setProperty?.("--indicator-h", `${h}px`);
  indicatorEl.dataset.indicatorX = String(x);
  indicatorEl.dataset.indicatorY = String(y);

  if (
    immediate ||
    prefersReducedMotion(win) ||
    Number.isNaN(prevX) ||
    Number.isNaN(prevY) ||
    (prevX === x && prevY === y)
  ) {
    if (indicatorEl.style) {
      indicatorEl.style.transform = "";
    }
    return NOOP_HANDLE;
  }

  if (indicatorEl.style) {
    indicatorEl.style.transform = "";
  }

  const handle = animateSpring(
    indicatorEl,
    {
      transform: [
        `translate3d(${prevX}px, ${prevY}px, 0)`,
        `translate3d(${x}px, ${y}px, 0)`,
      ],
    },
    {
      duration: 280,
      spring: MOTION_SPRINGS.indicator,
      win,
    }
  );

  activeIndicatorAnimations.set(indicatorEl, handle);
  handle.finished?.finally?.(() => {
    if (activeIndicatorAnimations.get(indicatorEl) === handle) {
      activeIndicatorAnimations.delete(indicatorEl);
      if (indicatorEl.style) {
        indicatorEl.style.transform = "";
      }
    }
  });

  return handle;
}

const activeBrandMorphs = new WeakMap();
const activeBrandPulses = new WeakMap();

function createTimedClassToggle(
  element,
  {
    addClass,
    removeClasses = [addClass],
    durationMs,
    win = globalThis.window,
    registry = null,
    onStart = null,
    onCleanup = null,
    extra = null,
  }
) {
  if (!element) {
    return NOOP_HANDLE;
  }

  const existing = registry?.get(element);
  if (existing) {
    existing.cancel();
  }

  if (prefersReducedMotion(win)) {
    return NOOP_HANDLE;
  }

  element.classList?.remove?.(...removeClasses);
  element.classList?.add?.(addClass);
  onStart?.();

  let active = true;
  let resolveFinished;
  const finished = new Promise((resolve) => {
    resolveFinished = resolve;
  });

  let handle;
  const cleanup = () => {
    element.classList?.remove?.(...removeClasses);
    onCleanup?.();
    if (registry?.get(element) === handle) {
      registry.delete(element);
    }
  };

  const timer = setTimeout(() => {
    if (!active) return;
    active = false;
    cleanup();
    resolveFinished();
  }, durationMs);
  timer?.unref?.();

  handle = {
    ...(extra || {}),
    finished,
    cancel() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      cleanup();
      resolveFinished();
    },
  };

  registry?.set(element, handle);
  return handle;
}

export function triggerBrandMorph(brandEl, { durationMs = 520, win = globalThis.window } = {}) {
  return createTimedClassToggle(brandEl, {
    addClass: "is-morphing",
    removeClasses: ["is-morphing"],
    durationMs,
    win,
    registry: activeBrandMorphs,
  });
}

export function triggerBrandTogglePulse(
  brandEl,
  { collapsed = false, durationMs = 360, win = globalThis.window } = {}
) {
  const direction = collapsed ? "collapse" : "expand";
  const pulseClass = collapsed ? "is-pulsing-collapse" : "is-pulsing-expand";

  return createTimedClassToggle(brandEl, {
    addClass: pulseClass,
    removeClasses: ["is-pulsing-collapse", "is-pulsing-expand"],
    durationMs,
    win,
    registry: activeBrandPulses,
    onStart() {
      if (brandEl.dataset) {
        brandEl.dataset.brandPulse = direction;
      }
    },
    onCleanup() {
      if (brandEl.dataset) {
        delete brandEl.dataset.brandPulse;
      }
    },
    extra: { direction },
  });
}
