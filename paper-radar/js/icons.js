import { el } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl(doc, tag, attrs = {}, children = []) {
  const node =
    typeof doc.createElementNS === "function"
      ? doc.createElementNS(SVG_NS, tag)
      : doc.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "className") {
      node.setAttribute("class", String(val));
    } else if (val === true) {
      node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(val));
    }
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

export function createBrandMarkSvg(doc, { size = 20, className = "brand-mark-svg" } = {}) {
  return svgEl(
    doc,
    "svg",
    {
      className,
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      fill: "none",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl(doc, "circle", {
        className: "brand-mark-orbit",
        cx: "12",
        cy: "12",
        r: "8.25",
        stroke: "currentColor",
        "stroke-width": "1.55",
        "stroke-linecap": "round",
        "stroke-dasharray": "42 12",
      }),
      svgEl(doc, "path", {
        className: "brand-mark-spark",
        d: "M12 4.6C12.55 8.8 15.2 11.45 19.4 12C15.2 12.55 12.55 15.2 12 19.4C11.45 15.2 8.8 12.55 4.6 12C8.8 11.45 11.45 8.8 12 4.6Z",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linejoin": "round",
        fill: "currentColor",
        "fill-opacity": "0.14",
      }),
      svgEl(doc, "circle", {
        className: "brand-mark-core",
        cx: "12",
        cy: "12",
        r: "1.8",
        fill: "currentColor",
      }),
    ]
  );
}

export function createBrandMark(
  doc,
  { size = 20, role = "brand-mark", className = "brand-mark" } = {}
) {
  return el(
    doc,
    "span",
    {
      className,
      "aria-hidden": "true",
      dataset: role ? { role } : undefined,
    },
    [createBrandMarkSvg(doc, { size })]
  );
}

export function createSidebarCollapseIcon(doc) {
  return svgEl(
    doc,
    "svg",
    {
      className: "sidebar-collapse-icon",
      viewBox: "0 0 20 20",
      width: "16",
      height: "16",
      fill: "none",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl(doc, "rect", {
        x: "2.5",
        y: "3.5",
        width: "15",
        height: "13",
        rx: "2.5",
        stroke: "currentColor",
        "stroke-width": "1.5",
      }),
      svgEl(doc, "path", {
        d: "M7.5 3.75V16.25",
        stroke: "currentColor",
        "stroke-width": "1.5",
      }),
      svgEl(doc, "path", {
        className: "sidebar-collapse-chevron",
        d: "M12.75 8L10.5 10L12.75 12",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ]
  );
}

const STROKE_BASE = {
  stroke: "currentColor",
  "stroke-width": "1.5",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
};

const SIDEBAR_ICON_SHAPES = {
  daily: [
    ["rect", { x: "3.5", y: "3", width: "13", height: "14", rx: "2" }],
    ["path", { d: "M6.5 7H13.5" }],
    ["path", { d: "M6.5 10.25H13.5" }],
    ["path", { d: "M6.5 13.5H10.5" }],
  ],
  deck: [
    ["rect", { x: "3", y: "3", width: "5.75", height: "5.75", rx: "1.4" }],
    ["rect", { x: "11.25", y: "3", width: "5.75", height: "5.75", rx: "1.4" }],
    ["rect", { x: "3", y: "11.25", width: "5.75", height: "5.75", rx: "1.4" }],
    ["rect", { x: "11.25", y: "11.25", width: "5.75", height: "5.75", rx: "1.4" }],
  ],
  innovations: [
    [
      "path",
      {
        d: "M9.5 3.25C10.1 6.75 11.75 8.4 15.25 9C11.75 9.6 10.1 11.25 9.5 14.75C8.9 11.25 7.25 9.6 3.75 9C7.25 8.4 8.9 6.75 9.5 3.25Z",
      },
    ],
    ["path", { d: "M15.25 13V16.5" }],
    ["path", { d: "M13.5 14.75H17" }],
  ],
  insights: [
    ["path", { d: "M3.5 16.25H16.5" }],
    ["path", { d: "M6 13.25V10" }],
    ["path", { d: "M10 13.25V6.5" }],
    ["path", { d: "M14 13.25V4.25" }],
  ],
  basket: [
    ["path", { d: "M4.5 8.5L6.75 4.25" }],
    ["path", { d: "M15.5 8.5L13.25 4.25" }],
    [
      "path",
      {
        d: "M2.75 8.5H17.25L15.8 15.25C15.62 16 14.95 16.5 14.18 16.5H5.82C5.05 16.5 4.38 16 4.2 15.25L2.75 8.5Z",
      },
    ],
    ["path", { d: "M8 11.5V13.75" }],
    ["path", { d: "M12 11.5V13.75" }],
  ],
  export: [
    [
      "path",
      {
        d: "M3.75 12.75V15C3.75 15.83 4.42 16.5 5.25 16.5H14.75C15.58 16.5 16.25 15.83 16.25 15V12.75",
      },
    ],
    ["path", { d: "M10 12.25V3.75" }],
    ["path", { d: "M6.75 7L10 3.75L13.25 7" }],
  ],
  import: [
    [
      "path",
      {
        d: "M3.75 12.75V15C3.75 15.83 4.42 16.5 5.25 16.5H14.75C15.58 16.5 16.25 15.83 16.25 15V12.75",
      },
    ],
    ["path", { d: "M10 3.75V12.25" }],
    ["path", { d: "M6.75 9L10 12.25L13.25 9" }],
  ],
  moon: [
    [
      "path",
      {
        d: "M15.6 12.35A6.15 6.15 0 0 1 7.65 4.4A6.25 6.25 0 1 0 15.6 12.35Z",
      },
    ],
  ],
  sun: [
    ["circle", { cx: "10", cy: "10", r: "3.25" }],
    ["path", { d: "M10 2.75V4.25" }],
    ["path", { d: "M10 15.75V17.25" }],
    ["path", { d: "M2.75 10H4.25" }],
    ["path", { d: "M15.75 10H17.25" }],
    ["path", { d: "M4.87 4.87L5.93 5.93" }],
    ["path", { d: "M14.07 14.07L15.13 15.13" }],
    ["path", { d: "M15.13 4.87L14.07 5.93" }],
    ["path", { d: "M5.93 14.07L4.87 15.13" }],
  ],
  lock: [
    ["rect", { x: "4.25", y: "9", width: "11.5", height: "7.75", rx: "2" }],
    ["path", { d: "M6.75 9V6.75A3.25 3.25 0 0 1 13.25 6.75V9" }],
  ],
  keyboard: [
    ["rect", { x: "2.75", y: "5", width: "14.5", height: "10", rx: "2" }],
    ["path", { d: "M5.75 8.25H6.25" }],
    ["path", { d: "M9.75 8.25H10.25" }],
    ["path", { d: "M13.75 8.25H14.25" }],
    ["path", { d: "M7.25 11.75H12.75" }],
  ],
  "chevron-left": [["path", { d: "M12.25 5.25L7.5 10L12.25 14.75" }]],
  "chevron-right": [["path", { d: "M7.75 5.25L12.5 10L7.75 14.75" }]],
  "chevron-down": [["path", { d: "M5.25 7.75L10 12.5L14.75 7.75" }]],
  branch: [
    ["circle", { cx: "6", cy: "5.25", r: "2" }],
    ["circle", { cx: "6", cy: "14.75", r: "2" }],
    ["circle", { cx: "14.25", cy: "8.25", r: "2" }],
    ["path", { d: "M6 7.25V12.75" }],
    ["path", { d: "M14.25 10.25C14.25 12.6 12.2 13.75 8 14.25" }],
  ],
};

export function createSidebarIcon(doc, name, { size = 16, className = "" } = {}) {
  const shapes = SIDEBAR_ICON_SHAPES[name];
  if (!shapes) {
    throw new Error(`Unknown sidebar icon: ${name}`);
  }
  const mergedClass = className
    ? `sidebar-icon sidebar-icon-${name} ${className}`
    : `sidebar-icon sidebar-icon-${name}`;
  return svgEl(
    doc,
    "svg",
    {
      className: mergedClass,
      "data-icon": name,
      viewBox: "0 0 20 20",
      width: String(size),
      height: String(size),
      fill: "none",
      "aria-hidden": "true",
      focusable: "false",
    },
    shapes.map(([tag, attrs]) => svgEl(doc, tag, { ...STROKE_BASE, ...attrs }))
  );
}
