// Sets Plasma up for tide (README.md's Setup): frees the Plasma shortcuts
// tide's keys take and binds tide's, sets dimming and focus stealing
// prevention, turns the script on, puts the layout widget on the first
// panel, and gives the lock screen the desktop's wallpaper. With tide's
// decoration installed (`make install-decoration`), it chooses it and
// gives it tide's Borders settings. `make setup` runs it; scripts' setup-kde can.
//
//   node scripts/setup.mjs [--dry-run] [--batch FILE]
//
// --batch FILE adds each shortcut it sets, written now or before, to FILE,
// a line apiece in the batch form of scripts' kdeshortcut.py (component,
// action, keys split by spaces or "none", label; tab-separated), which
// pushes them into the running session, as scripts' setup-kde does with its
// own.
//
// Only kreadconfig6, kwriteconfig6 and gdbus are run, so `plan` tests
// with no Plasma. It exits 1 if a step couldn't be done, having said which. Plasma reads its shortcuts as the session starts, so
// they take effect at the next login. The script starts now, if KWin is
// running, so its shortcuts are there for a live apply to bind.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEYS } from "../src/keys.js";

// The Plasma shortcuts that hold tide's keys, as Plasma 6.7 binds them:
// [file group, entry, the keys of its to give up].
export const TAKEN = [
  ["kwin", "Walk Through Windows", ["Alt+Tab", "Meta+Tab"]],
  ["kwin", "Walk Through Windows of Current Application", ["Meta+`"]],
  ["kwin", "Window Maximize", ["Meta+PgUp"]],
  ["kwin", "Window Minimize", ["Meta+PgDown"]],
  ["kwin", "Window Quick Tile Left", ["Meta+Left"]],
  ["kwin", "Window Quick Tile Right", ["Meta+Right"]],
  ["kwin", "Window Quick Tile Top", ["Meta+Up"]],
  ["kwin", "Window Quick Tile Bottom", ["Meta+Down"]],
  ["kwin", "Window Restore", ["Meta+Backspace"]],
  ["kwin", "Window to Next Screen", ["Meta+Shift+Right"]],
  ["kwin", "Window to Previous Screen", ["Meta+Shift+Left"]],
  ["kwin", "view_actual_size", ["Meta+0"]],
  ["kwin", "view_zoom_in", ["Meta+="]],
  ["kwin", "view_zoom_out", ["Meta+-"]],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ["plasmashell", `activate task manager entry ${n}`, [`Meta+${n}`]]),
  ["org.kde.plasma.emojier.desktop", "_launch", ["Meta+."]],
];

// tide's keys whose default was another key before they followed tide for
// Linux's: name → the old default. One still on its old default moves to
// the new one, or none; one you changed stays.
export const FORMER = {
  "tide-maximize": "Meta+Up",
  "tide-fullscreen": "Meta+Shift+Up",
  "tide-restore": "Meta+Down",
};

// kwinrc's settings for tide: Dim Inactive at the strength tide's KDE
// setup had, on every inactive app window and nothing else (tide SPEC.md
// §6.2), and KWin's focus stealing prevention at Medium (tide SPEC.md
// §14.1).
export const KWINRC = [
  ["Plugins", "tideEnabled", "true"],
  ["Plugins", "diminactiveEnabled", "true"],
  ["Effect-diminactive", "Strength", "15"],
  ["Effect-diminactive", "DimByGroup", "false"],
  ["Effect-diminactive", "DimPanels", "false"],
  ["Effect-diminactive", "DimDesktop", "false"],
  ["Effect-diminactive", "DimKeepAbove", "false"],
  ["Effect-diminactive", "DimFullScreen", "false"],
  ["Windows", "FocusStealingPreventionLevel", "2"],
];

// tide's Borders settings (tide SPEC.md §6.2), with tide's defaults, as
// tide's shell/lib/appearance.mjs has them: which windows cast a shadow,
// how far it reaches, how wide a border is, and whether corners are round.
export const APPEARANCE = { shadows: "focused", shadowSize: 16, borderWidth: 0, roundedCorners: true };
export const SHADOWS = ["none", "floating", "focused", "all"];
export const SHADOW_SIZE_MAX = 32;
export const BORDER_WIDTH_MAX = 16;

// What's wrong with setting `key`'s value, or null.
function appearanceError(key, v) {
  switch (key) {
    case "shadows":
      return SHADOWS.includes(v) ? null : `shadows must be one of ${SHADOWS.map((m) => `"${m}"`).join(", ")}`;
    case "shadowSize":
      return Number.isInteger(v) && v >= 0 && v <= SHADOW_SIZE_MAX ? null : `shadowSize must be a whole number from 0 to ${SHADOW_SIZE_MAX}`;
    case "borderWidth":
      return Number.isInteger(v) && v >= 0 && v <= BORDER_WIDTH_MAX ? null : `borderWidth must be a whole number from 0 to ${BORDER_WIDTH_MAX}`;
    case "roundedCorners":
      return typeof v === "boolean" ? null : "roundedCorners must be true or false";
    default:
      return null;
  }
}

// The Borders settings in effect, from the text of tide's appearance.json
// and appearance.local.json, each null when there's no such file: the
// local file's win, and tide's defaults stand for the rest. A file or a
// setting that makes no sense is named in `errors`, and left out.
export function appearance(files) {
  const settings = { ...APPEARANCE };
  const errors = [];
  for (const [name, text] of files) {
    if (text === null) continue;
    let value;
    try {
      value = JSON.parse(text);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
      continue;
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      errors.push(`${name}: expected an object of settings`);
      continue;
    }
    for (const key of Object.keys(APPEARANCE)) {
      if (value[key] === undefined) continue;
      const error = appearanceError(key, value[key]);
      if (error) errors.push(`${name}: ${error}`);
      else settings[key] = value[key];
    }
  }
  return { settings, errors };
}

// kwinrc's settings for tide's decoration (decoration/): KWin's choice of
// it, and the Borders settings as it reads them.
export function decorationSettings(settings) {
  return [
    ["org.kde.kdecoration2", "library", "org.tide.decoration"],
    ["tide-decoration", "Shadows", settings.shadows],
    ["tide-decoration", "ShadowSize", String(settings.shadowSize)],
    ["tide-decoration", "BorderWidth", String(settings.borderWidth)],
    ["tide-decoration", "RoundedCorners", String(settings.roundedCorners)],
  ];
}

// Prints the first desktop's wallpaper, as Plasma's image wallpaper keeps
// it, or nothing for another kind.
export const WALLPAPER_SCRIPT =
  'const d = desktops()[0]; if (d && d.wallpaperPlugin === "org.kde.image") {' +
  ' d.currentConfigGroup = ["Wallpaper", "org.kde.image", "General"]; print(d.readConfig("Image")); }';

// The lock screen's wallpaper, as its settings keep it: the desktop's image.
export function lockWallpaper(image) {
  if (!image) return [];
  const groups = ["Greeter", "Wallpaper", "org.kde.image", "General"];
  return [
    { file: "kscreenlockerrc", groups: ["Greeter"], key: "WallpaperPlugin", value: "org.kde.image" },
    { file: "kscreenlockerrc", groups, key: "Image", value: image },
  ];
}

// Puts the layout widget on the panel with the Pager, or else the first,
// unless one has it.
export const WIDGET_SCRIPT =
  'if (!panels().some((p) => p.widgets("org.tide.layout").length > 0) && panels().length > 0)' +
  ' (panels().find((p) => p.widgets("org.kde.plasma.pager").length > 0) || panels()[0])' +
  '.addWidget("org.tide.layout");';

// Moves the layout widget to just after the Pager, as tide's bar has the
// layout symbol after the workspaces, or after the panel's first widget,
// the launcher, with no Pager. A widget's index is its place in its panel,
// which Plasma moves it to as it's set; a widget just added has none yet,
// so this runs after WIDGET_SCRIPT, not with it.
export const PLACE_SCRIPT =
  'for (const p of panels()) for (const t of p.widgets("org.tide.layout")) {' +
  ' const pager = p.widgets("org.kde.plasma.pager")[0];' +
  ' const after = pager ? pager.index : 0;' +
  ' const want = t.index >= 0 && t.index < after ? after : after + 1;' +
  ' if (t.index !== want && want < p.widgets().length) t.index = want; }';

// Has each of Plasma's Pagers show its desktops' names, tide's workspace
// names, where it shows none by default (its displayedText: 0 numbers, 1
// names, 2 nothing).
export const PAGER_SCRIPT =
  'for (const p of panels()) for (const w of p.widgets("org.kde.plasma.pager")) {' +
  ' w.currentConfigGroup = ["General"]; w.writeConfig("displayedText", 1); }';

// A KConfig list's items, as KConfig writes one: split on commas, with a
// comma or backslash in an item escaped by a backslash.
export function splitList(text) {
  const items = [""];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) items[items.length - 1] += text[++i];
    else if (c === ",") items.push("");
    else items[items.length - 1] += c;
  }
  return items;
}

export function joinList(items) {
  return items.map((s) => s.replace(/\\/g, "\\\\").replace(/,/g, "\\,")).join(",");
}

// A shortcut entry's value, the list "active,default,friendly name" (as
// KGlobalAccel keeps it), with its key lists split on tabs. Null for one
// not set.
export function parseEntry(value) {
  if (value === null || value === undefined || value === "") return null;
  const [active, def, ...name] = splitList(value);
  const keys = (s) => (s === undefined || s === "" || s === "none" ? [] : s.split("\t"));
  return { active: keys(active), default: keys(def), name: name.join(",") };
}

export function formatEntry({ active, default: def, name }) {
  const keys = (l) => (l.length === 0 ? "none" : l.join("\t"));
  return joinList([keys(active), keys(def), name]);
}

// The writes that set Plasma up, each {file, group, key, value}, given
// read(file, group, key), which gives a value or null. `decoration` is
// tide's Borders settings when its decoration is installed, and null when
// it isn't: KWin then keeps the decoration it has.
export function plan(read, decoration = null) {
  const writes = [];
  for (const [group, entry, keys] of TAKEN) {
    const e = parseEntry(read("kglobalshortcutsrc", group, entry));
    if (!e) continue;
    const active = e.active.filter((k) => !keys.includes(k));
    if (active.length !== e.active.length) {
      writes.push({ file: "kglobalshortcutsrc", group, key: entry, value: formatEntry({ ...e, active }) });
    }
  }
  for (const k of KEYS) {
    const e = parseEntry(read("kglobalshortcutsrc", "kwin", k.name));
    const former = !!e && e.active.length === 1 && e.active[0] === FORMER[k.name];
    if (!k.key && !former) continue;
    // One you bound yourself stays as you have it.
    if (e && e.active.length > 0 && !former) continue;
    const keys = k.key ? [k.key] : [];
    writes.push({
      file: "kglobalshortcutsrc",
      group: "kwin",
      key: k.name,
      value: formatEntry({ active: keys, default: keys, name: `tide: ${k.title}` }),
    });
  }
  for (const [group, key, value] of KWINRC.concat(decoration ? decorationSettings(decoration) : [])) {
    if (read("kwinrc", group, key) !== value) writes.push({ file: "kwinrc", group, key, value });
  }
  return writes;
}

// The Plasma shortcuts tide's keys take, and tide's own, as the config has
// them: what the running session should hold once `plan`'s writes are made.
// The live apply gets them all, not only those written, as KGlobalAccel
// keeps the old ones until the next login.
export function shortcutEntries(read) {
  const out = [];
  const add = (group, key) => {
    const value = read("kglobalshortcutsrc", group, key);
    if (value !== null) out.push({ file: "kglobalshortcutsrc", group, key, value });
  };
  for (const [group, entry] of TAKEN) add(group, entry);
  // A key with none now but a former default goes too, so the session
  // lets the old key go.
  for (const k of KEYS) if (k.key || FORMER[k.name]) add("kwin", k.name);
  return out;
}

// The shortcut entries among `writes`, as kdeshortcut.py batch lines.
export function batchLines(writes) {
  return writes
    .filter((w) => w.file === "kglobalshortcutsrc")
    .map((w) => {
      const e = parseEntry(w.value);
      const keys = e.active.length === 0 ? "none" : e.active.join(" ");
      return `${w.group}\t${w.key}\t${keys}\t${e.name}\n`;
    })
    .join("");
}

// Where tide's decoration is, if it's installed: under a Qt plugin
// directory, the user's own, as `make install-decoration` has it, one
// QT_PLUGIN_PATH names, or Qt's (`qtDirs`).
export function decorationInstalled(env, home, qtDirs, exists) {
  const dirs = [join(home, ".local", "lib", "qt6", "plugins")]
    .concat((env.QT_PLUGIN_PATH ?? "").split(":").filter((d) => d !== ""))
    .concat(qtDirs);
  return dirs.some((d) => exists(join(d, "org.kde.kdecoration3", "org.tide.decoration.so")));
}

// Where KWin finds tide's script, as kpackagetool6 installs it: the first
// data directory, the user's own then the system's, that has it.
export function scriptPath(env, home, exists) {
  const dirs = [env.XDG_DATA_HOME || join(home, ".local", "share")]
    .concat((env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":").filter((d) => d !== ""));
  return dirs.map((d) => join(d, "kwin", "scripts", "tide", "contents", "code", "main.js")).find(exists) ?? null;
}

// gdbus's arguments for a call on the session bus. Each argument goes as a
// quoted GVariant string, which JSON's quoting is: gdbus would otherwise
// quote one it can't parse without escaping its backslashes. gdbus, not
// qdbus6, as every distro ships it with GLib, where qdbus6 is Debian's name
// alone (Fedora's is qdbus-qt6), and scripts' setup installs it.
export function gdbusArgs(dest, path, method, args) {
  return ["call", "--session", "--dest", dest, "--object-path", path, "--method", method,
    ...args.map((a) => JSON.stringify(String(a)))];
}

const ESCAPES = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

// The value of a reply as gdbus prints it, `(value,)`: a boolean, a number
// or a string; undefined for a reply with none, `()`.
export function gdbusValue(text) {
  const t = text.trim();
  if (t === "()") return undefined;
  if (!t.startsWith("(") || !t.endsWith(",)")) throw new Error(`gdbus replied ${JSON.stringify(t)}`);
  const v = t.slice(1, -2).trim();
  if (v === "true" || v === "false") return v === "true";
  if (/^-?\d+$/.test(v)) return Number(v);
  const quote = v[0];
  if ((quote !== "'" && quote !== '"') || v.at(-1) !== quote) throw new Error(`gdbus replied ${JSON.stringify(t)}`);
  let out = "";
  for (let i = 1; i < v.length - 1; i++) {
    if (v[i] !== "\\") {
      out += v[i];
      continue;
    }
    const c = v[++i];
    if (c === "u" || c === "U") {
      const n = c === "u" ? 4 : 8;
      out += String.fromCodePoint(parseInt(v.slice(i + 1, i + 1 + n), 16));
      i += n;
    } else {
      out += ESCAPES[c] ?? c;
    }
  }
  return out;
}

// Starts tide's script in the running KWin, unless it's running already,
// and returns once it has run, its shortcuts registered. Turned on in
// kwinrc, KWin would load it only once it next reads its settings, 200 ms
// after `reconfigure`, and run it after that (KWin's
// `Workspace::reconfigure`, `Scripting::start`), too late for the live
// apply that follows. Run over D-Bus, `Script::run` replies once KWin has
// evaluated it. A script that throws as it starts is deleted, so it's
// asked for again. `call(dest, path, method, ...args)` makes a D-Bus call
// and gives its reply's value. Returns what it did, to say.
export function startScript(call, path) {
  const loaded = () => call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.isScriptLoaded", "tide");
  if (loaded() === true) return "running";
  if (path === null) return "missing";
  const id = call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", path, "tide");
  // -1: KWin loaded it since it was asked, so it starts on its own.
  if (id === -1) return "running";
  if (!Number.isInteger(id) || id < 0) throw new Error(`KWin gave ${JSON.stringify(id)} for the script's number`);
  call("org.kde.KWin", `/Scripting/Script${id}`, "org.kde.kwin.Script.run");
  return loaded() === true ? "started" : "failed";
}

// The text of `path`, or null when there's no such file.
function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function main() {
  const dry = process.argv.includes("--dry-run");
  const at = process.argv.indexOf("--batch");
  const batch = at >= 0 ? process.argv[at + 1] : null;
  if (at >= 0 && !batch) {
    console.error("--batch needs a file");
    process.exit(2);
  }
  const call = (dest, path, method, ...args) => gdbusValue(run("gdbus", gdbusArgs(dest, path, method, args)));
  const shell = (script) => call("org.kde.plasmashell", "/PlasmaShell", "org.kde.PlasmaShell.evaluateScript", script);
  // A step that couldn't be done says so, and setup exits 1 after the rest.
  let failed = 0;
  const problem = (message) => {
    console.error(message);
    failed++;
  };
  const read = (file, group, key) => {
    const v = run("kreadconfig6", ["--file", file, "--group", group, "--key", key]).replace(/\n$/, "");
    return v === "" ? null : v;
  };
  let image = null;
  try {
    image = String(shell(WALLPAPER_SCRIPT) ?? "").trim();
  } catch (e) {
    problem(`couldn't ask Plasma for the desktop's wallpaper (${String(e.stderr || e.message).trim()}), so the lock screen keeps its own`);
  }
  // Qt's own plugin directory, for a decoration installed for everyone.
  // Without qtpaths6 only the user's own is looked in.
  let qtDirs = [];
  try {
    qtDirs = [run("qtpaths6", ["--plugin-dir"]).trim()].filter((d) => d !== "");
  } catch (e) {
    console.error(`couldn't ask Qt where its plugins are (${e.code ?? e.message}), so tide's decoration is looked for only in your own`);
  }
  let decoration = null;
  if (decorationInstalled(process.env, homedir(), qtDirs, existsSync)) {
    const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "tide");
    const found = appearance(["appearance.json", "appearance.local.json"].map((f) => [f, readText(join(dir, f))]));
    for (const e of found.errors) console.error(`${e}; using tide's default`);
    decoration = found.settings;
  } else {
    console.log("tide's decoration isn't installed, so windows keep Plasma's: make install-decoration adds it (README.md).");
  }
  const writes = plan(read, decoration).map((w) => ({ ...w, groups: [w.group] }));
  writes.push(...lockWallpaper(image));
  for (const w of writes) {
    console.log(`${w.file} [${w.groups.join("][")}] ${w.key}=${w.value.replace(/\t/g, "\\t")}`);
    if (!dry) run("kwriteconfig6", ["--file", w.file, ...w.groups.flatMap((g) => ["--group", g]), "--key", w.key, w.value]);
  }
  if (dry) return;
  if (batch) appendFileSync(batch, batchLines(shortcutEntries(read)));
  try {
    const started = startScript(call, scriptPath(process.env, homedir(), existsSync));
    if (started === "started") console.log("Started tide in this session.");
    if (started === "failed") problem("tide stopped as it started; journalctl --user -b -g main.js says why");
    if (started === "missing") problem("tide's script isn't installed, so it can't start: make install puts it in");
  } catch (e) {
    problem(`couldn't start tide in this session (${String(e.stderr || e.message).trim()}); it starts at the next login`);
  }
  try {
    call("org.kde.KWin", "/KWin", "org.kde.KWin.reconfigure");
  } catch (e) {
    problem(`couldn't have KWin read its settings again (${String(e.stderr || e.message).trim()}); they apply at the next login`);
  }
  try {
    shell(WIDGET_SCRIPT);
  } catch (e) {
    problem(`couldn't put the layout widget on a panel (${String(e.stderr || e.message).trim()}); add "tide Layout" from Add Widgets`);
  }
  try {
    shell(PLACE_SCRIPT);
  } catch (e) {
    problem(`couldn't move the layout widget next to the Pager (${String(e.stderr || e.message).trim()}); drag it there in Edit Mode`);
  }
  try {
    shell(PAGER_SCRIPT);
  } catch (e) {
    problem(`couldn't have the Pager show the workspaces' names (${String(e.stderr || e.message).trim()}); set Text to "Desktop name" in Configure Pager`);
  }
  if (!batch) console.log("tide's keys take over from Plasma's at the next login.");
  if (failed > 0) process.exit(1);
}

// Whether node was run on this file, rather than a test importing it. The
// two are compared as real paths: this module's URL escapes a space and has
// its links resolved, where the path node was given has neither.
function isMain() {
  const script = process.argv[1];
  return script !== undefined && realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
}

if (isMain()) main();
