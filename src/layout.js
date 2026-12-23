// Each workspace part's layout (SPEC.md §4.1): its window order, its mode
// and each mode's main share (mfact) and master count. Free of KWin's API,
// so it tests in plain Node. A port of tidemo's hammerspoon/tide/layout.lua,
// itself after tide's hypr/tide/layout.lua; the geometry is tide's,
// unchanged (geometry.js).
import * as geometry from "./geometry.js";

// tide's defaults, so a workspace looks the same on every desktop.
export const DEFAULTS = {
  ultrawideAspect: 2.1,
  defaultMode: { normal: "tile", ultrawide: "threecol" },
  single: [
    { minAspect: 2.1, width: 0.8 },
    { minAspect: 3.2, width: 0.6 },
  ],
  modes: {
    tile: { mfact: 0.55, nmaster: 1 },
    threecol: { mfact: 0.5, nmaster: 1 },
    twocol: { mfact: 0.72, nmaster: 2 },
    monocle: {},
  },
  cycle: ["tile", "threecol", "twocol"],
  // Where a new window goes: the "end" of the stack, the "top" of it, "next"
  // after the focused window, or in as the "master".
  newWindow: "end",
  mfactStep: 0.025,
};

export const SYMBOLS = { tile: "[]=", threecol: "|M|", twocol: "||=", monocle: "[M]" };

// What tide's bar shows for `mode` with `tiled` tiled windows: monocle
// shows how many windows it hides, `[n]`, and `[M]` while it hides none, as
// tide's shell/lib/layouts.mjs's layoutSymbol does.
export function symbol(mode, tiled) {
  if (mode === "monocle" && tiled > 1) return `[${tiled - 1}]`;
  return SYMBOLS[mode] ?? "";
}

export function copy(v) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

// A new part, in the default mode for its area's shape.
export function create(area, config = DEFAULTS) {
  const aspect = area && area.h > 0 ? area.w / area.h : 0;
  const mode = aspect >= config.ultrawideAspect ? config.defaultMode.ultrawide : config.defaultMode.normal;
  return { mode, opts: copy(config.modes), order: [] };
}

// Puts `id` into the order where config.newWindow says. `focused` is the
// window that had focus, for "next". `tiled` is the order filtered to the
// windows that are tiled now, for "top": the order also holds the part's
// minimized, floating and fullscreen windows, which are no masters, so the
// top of the stack is after the last master of those tiled.
export function insert(part, id, focused, config = DEFAULTS, tiled = part.order) {
  if (part.order.includes(id)) return;
  const nmaster = part.opts[part.mode]?.nmaster ?? 1;
  let at = part.order.length;
  if (config.newWindow === "master") at = 0;
  else if (config.newWindow === "top") {
    const masters = Math.min(nmaster, tiled.length);
    if (masters > 0) at = part.order.indexOf(tiled[masters - 1]) + 1;
    else if (tiled.length > 0) at = part.order.indexOf(tiled[0]);
  } else if (config.newWindow === "next") {
    const i = part.order.indexOf(focused);
    if (i >= 0) at = i + 1;
  }
  part.order.splice(at, 0, id);
}

export function remove(part, id) {
  const i = part.order.indexOf(id);
  if (i >= 0) part.order.splice(i, 1);
}

// The window `delta` places from `id` in `ids`, wrapping round. `ids` is
// the order filtered to the windows that are tiled now.
export function neighbor(ids, id, delta) {
  if (ids.length === 0) return null;
  const i = ids.indexOf(id);
  if (i < 0) return ids[0];
  return ids[(((i + delta) % ids.length) + ids.length) % ids.length];
}

function swap(list, a, b) {
  const i = list.indexOf(a);
  const j = list.indexOf(b);
  if (i >= 0 && j >= 0) [list[i], list[j]] = [list[j], list[i]];
}

// Swaps `id` with its neighbor `delta` places along `ids`.
export function move(part, ids, id, delta) {
  const other = neighbor(ids, id, delta);
  if (other !== null && other !== id) swap(part.order, id, other);
}

// Swaps two windows, as a drag of one onto the other does.
export function swapWindows(part, a, b) {
  swap(part.order, a, b);
}

// Alt+Tab (tide SPEC.md §6.6): any other window swaps with the master,
// which the part remembers; the master swaps with the window that was
// master before it, or with the next window, as dwm's zoom, if that one's
// gone.
export function swapMaster(part, ids, id) {
  if (ids.length < 2 || !ids.includes(id)) return;
  let other;
  let displaced;
  if (ids[0] === id) {
    const prev = part.prevMaster;
    other = prev !== id && ids.includes(prev) ? prev : ids[1];
    displaced = id;
  } else {
    other = ids[0];
    displaced = other;
  }
  part.prevMaster = displaced;
  swap(part.order, id, other);
}

export function mfact(part, delta) {
  const o = part.opts[part.mode];
  if (o?.mfact !== undefined) {
    o.mfact = Math.round(geometry.clamp(o.mfact + delta, geometry.MFACT_MIN, geometry.MFACT_MAX) * 1000) / 1000;
    delete o.colW;
  }
}

export function setMfact(part, value) {
  const o = part.opts[part.mode];
  if (o?.mfact !== undefined) {
    o.mfact = geometry.clamp(value, geometry.MFACT_MIN, geometry.MFACT_MAX);
    delete o.colW;
  }
}

export function setCols(part, colW, mfactValue = null) {
  const o = part.opts[part.mode];
  if (!o) return;
  o.colW = colW.slice();
  if (mfactValue !== null && mfactValue !== undefined && o.mfact !== undefined) {
    o.mfact = geometry.clamp(mfactValue, geometry.MFACT_MIN, geometry.MFACT_MAX);
  }
}

// The fewest masters each mode with a master takes, as tide's
// shell/lib/layouts.mjs checks them: tile's 0 is all rows.
export const MIN_MASTERS = { tile: 0, threecol: 1, twocol: 1 };

export function nmaster(part, delta) {
  const o = part.opts[part.mode];
  if (o?.nmaster !== undefined) {
    o.nmaster = Math.max(MIN_MASTERS[part.mode] ?? 1, o.nmaster + delta);
    delete o.colW;
  }
}

// The mode changes to `mode`, keeping the one before as lastMode, for the
// layout used last (dwm's Super+Space).
export function setMode(part, mode) {
  if (mode !== part.mode) part.lastMode = part.mode;
  part.mode = mode;
}

// The mode used before this one, so two presses come back; with none yet,
// nothing. Monocle's toggle still goes back to the mode before it.
export function last(part) {
  const to = part.lastMode;
  if (!to) return;
  if (to === "monocle") part.prevMode = part.mode;
  else if (part.mode === "monocle") part.prevMode = undefined;
  setMode(part, to);
}

// Steps through config.cycle; from monocle, steps from the mode before it.
export function cycle(part, delta, config = DEFAULTS) {
  const list = config.cycle;
  const from = part.mode === "monocle" ? (part.prevMode ?? list[0]) : part.mode;
  const i = Math.max(0, list.indexOf(from));
  part.prevMode = undefined;
  setMode(part, list[(((i + delta) % list.length) + list.length) % list.length]);
}

// Out of monocle it goes back to the mode before it. A part that started
// in monocle has none, so it takes the cycle's first, as tide's does: the
// default mode would be monocle again, and the key would do nothing.
export function toggleMonocle(part, config = DEFAULTS) {
  if (part.mode === "monocle") {
    const back = part.prevMode ?? config.cycle[0];
    part.prevMode = undefined;
    setMode(part, back);
  } else {
    part.prevMode = part.mode;
    setMode(part, "monocle");
  }
}

// The single-window rule in force: a width a lone window was dragged to on
// this part beats the configured one.
export function singleRules(part, config = DEFAULTS) {
  return part.singleWidth ? [{ minAspect: 0, width: part.singleWidth }] : config.single;
}

// Boxes for `ids` (the tiled windows, in order) in `area`, as a Map from id.
export function arrange(part, area, ids, config = DEFAULTS) {
  const boxes = geometry.arrange(part.mode, area, ids.length, part.opts[part.mode], singleRules(part, config));
  return new Map(ids.map((id, i) => [id, boxes[i]]));
}

// What tide's decoration is told of a window that's no tile.
export const FLOATING = -1;

// A window's sides, as Qt::Edges numbers them, which tide's decoration
// takes (decoration/zones.h).
export const EDGES = { top: 1, left: 2, right: 4, bottom: 8 };

// The sides of tiled window `i` of `n` that a drag moves, as EDGES added
// up (tide SPEC.md §6.6): every interior vertical column edge (including
// between twocol's masters), and a lone window's sides when it isn't as
// wide as `area`. `box` is the window's own. Screen edges are never
// returned, rows within a column are equal, and monocle has none.
export function dragEdges(part, n, i, box, area) {
  const { left, right } = EDGES;
  if (n === 1) return box.w < area.w ? left | right : 0;
  const o = part.opts[part.mode] || {};
  if (part.mode === "tile") {
    const m = geometry.clamp(o.nmaster ?? 1, 0, n);
    if (m === 0 || m === n) return 0;
    return i < m ? right : left;
  }
  if (part.mode === "threecol") {
    const m = geometry.clamp(o.nmaster ?? 1, 1, n);
    const s = n - m;
    if (s === 0) return 0;
    if (s === 1) return i < m ? right : left;
    if (i < m) return left | right;
    // The stack alternates right, left, right...
    return (i - m) % 2 === 0 ? left : right;
  }
  if (part.mode === "twocol") {
    const m = geometry.clamp(o.nmaster ?? 2, 1, n);
    const ncols = m === n ? m : m + 1;
    if (ncols < 2) return 0;
    if (i >= m) return left;
    return (i > 0 ? left : 0) | (i < ncols - 1 ? right : 0);
  }
  return 0;
}

// What the settings change on a part already made, as tide's reload does
// (tide SPEC.md §16): it keeps its mode, and takes the new mfact and master
// count, losing any it was given with the keys.
export function reconfigure(part, config) {
  part.opts = copy(config.modes);
}
