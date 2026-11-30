// Tests for setup.mjs's plan: what it writes over Plasma's own settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEYS } from "../src/keys.js";
import {
  APPEARANCE,
  appearance,
  batchLines,
  decorationInstalled,
  formatEntry,
  gdbusArgs,
  gdbusValue,
  lockWallpaper,
  parseEntry,
  plan,
  scriptPath,
  shortcutEntries,
  startScript,
} from "./setup.mjs";

// Plasma 6.7's own bindings, as its kglobalshortcutsrc has them.
const PLASMA = {
  "kglobalshortcutsrc kwin Walk Through Windows": "Alt+Tab\tMeta+Tab,Alt+Tab\tMeta+Tab,Walk Through Windows",
  "kglobalshortcutsrc kwin Walk Through Windows of Current Application":
    "Alt+`\tMeta+`,Alt+`\tMeta+`,Walk Through Windows of Current Application",
  "kglobalshortcutsrc kwin Window Quick Tile Left": "Meta+Left,Meta+Left,Quick Tile Window to the Left",
  "kglobalshortcutsrc plasmashell activate task manager entry 1": "Meta+1,Meta+1,Activate Task Manager Entry 1",
  "kglobalshortcutsrc kwin tide-zoom": "none,Alt+Tab,tide: Make the window the master",
  "kglobalshortcutsrc kwin tide-go-1": "Meta+F1,Meta+1,tide: Go to workspace 1",
  "kwinrc Plugins tideEnabled": "true",
};

function writes(config = PLASMA) {
  const out = new Map();
  for (const w of plan((file, group, key) => config[`${file} ${group} ${key}`] ?? null)) {
    out.set(`${w.file} ${w.group} ${w.key}`, w.value);
  }
  return out;
}

test("an entry's value splits into keys, and back", () => {
  const e = parseEntry("Alt+Tab\tMeta+Tab,none,Walk\\, Through");
  assert.deepEqual(e, { active: ["Alt+Tab", "Meta+Tab"], default: [], name: "Walk, Through" });
  assert.equal(formatEntry(e), "Alt+Tab\tMeta+Tab,none,Walk\\, Through");
  assert.equal(parseEntry(null), null);
});

test("a key with a comma or backslash keeps KConfig's escaping", () => {
  const e = parseEntry("Meta+Left\tCtrl+\\,\tCtrl+\\\\,Meta+Left,Quick Tile Window to the Left");
  assert.deepEqual(e.active, ["Meta+Left", "Ctrl+,", "Ctrl+\\"]);
  const w = plan((file, group, key) =>
    key === "Window Quick Tile Left" ? "Meta+Left\tCtrl+\\,,Meta+Left,Quick Tile Window to the Left" : null,
  ).find((x) => x.key === "Window Quick Tile Left");
  assert.equal(w.value, "Ctrl+\\,,Meta+Left,Quick Tile Window to the Left");
});

test("Plasma gives up only the keys tide takes", () => {
  const w = writes();
  assert.equal(w.get("kglobalshortcutsrc kwin Walk Through Windows"), "none,Alt+Tab\tMeta+Tab,Walk Through Windows");
  assert.equal(
    w.get("kglobalshortcutsrc kwin Walk Through Windows of Current Application"),
    "Alt+`,Alt+`\tMeta+`,Walk Through Windows of Current Application",
  );
  assert.equal(w.get("kglobalshortcutsrc plasmashell activate task manager entry 1"), "none,Meta+1,Activate Task Manager Entry 1");
  assert.ok(!w.has("kglobalshortcutsrc kwin Window Quick Tile Right"), "an entry not there is left alone");
});

test("tide's keys are bound, but one you bound yourself stays", () => {
  const w = writes();
  assert.equal(w.get("kglobalshortcutsrc kwin tide-zoom"), "Alt+Tab,Alt+Tab,tide: Make the window the master");
  assert.ok(!w.has("kglobalshortcutsrc kwin tide-go-1"));
  assert.equal(w.get("kglobalshortcutsrc kwin tide-send-1"), "Meta+!,Meta+!,tide: Send the window to workspace 1");
  const bound = [...w.keys()].filter((k) => k.startsWith("kglobalshortcutsrc kwin tide-"));
  assert.equal(bound.length, KEYS.filter((k) => k.key).length - 1);
});

test("a key with no default, such as going to the next window wanting attention, isn't bound", () => {
  const w = writes();
  assert.ok(!w.has("kglobalshortcutsrc kwin tide-next-attention"));
  assert.ok(!w.has("kglobalshortcutsrc kwin tide-restore"));
  const mine = writes({ "kglobalshortcutsrc kwin tide-next-attention": "Meta+U,none,tide: Go to the next window wanting attention" });
  assert.ok(!mine.has("kglobalshortcutsrc kwin tide-next-attention"), "one you gave it stays");
});

test("a key on its default from before tide's moves to tide's, but one you changed stays", () => {
  const w = writes({
    "kglobalshortcutsrc kwin tide-maximize": "Meta+Up,none,tide: Maximize the window",
    "kglobalshortcutsrc kwin tide-restore": "Meta+Down,none,tide: Restore the window",
    "kglobalshortcutsrc kwin tide-fullscreen": "Meta+F,none,tide: Make the window fullscreen",
  });
  assert.equal(w.get("kglobalshortcutsrc kwin tide-maximize"), "Meta+X,Meta+X,tide: Toggle maximize");
  assert.equal(w.get("kglobalshortcutsrc kwin tide-restore"), "none,none,tide: Restore the window");
  assert.ok(!w.has("kglobalshortcutsrc kwin tide-fullscreen"));
  assert.equal(w.get("kglobalshortcutsrc kwin tide-focus-above"), "Meta+Up,Meta+Up,tide: Focus the window above");
});

test("the dimming and focus settings are written, but not what's set already", () => {
  const w = writes();
  assert.equal(w.get("kwinrc Effect-diminactive DimByGroup"), "false");
  assert.equal(w.get("kwinrc Windows FocusStealingPreventionLevel"), "2");
  assert.ok(!w.has("kwinrc Plugins tideEnabled"));
});

test("run again, it writes nothing more", () => {
  const config = { ...PLASMA };
  for (const [k, v] of writes(config)) config[k] = v;
  assert.deepEqual([...writes(config).keys()], []);
});

function decorationWrites(settings, config = {}) {
  const out = new Map();
  for (const w of plan((file, group, key) => config[`${file} ${group} ${key}`] ?? null, settings)) {
    if (w.group === "tide-decoration" || w.group === "org.kde.kdecoration2") out.set(`${w.group} ${w.key}`, w.value);
  }
  return out;
}

test("with tide's decoration installed, KWin is given it and tide's Borders settings", () => {
  assert.deepEqual([...decorationWrites(APPEARANCE)], [
    ["org.kde.kdecoration2 library", "org.tide.decoration"],
    ["tide-decoration Shadows", "focused"],
    ["tide-decoration ShadowSize", "16"],
    ["tide-decoration BorderWidth", "0"],
    ["tide-decoration RoundedCorners", "true"],
  ]);
  const yours = { shadows: "all", shadowSize: 24, borderWidth: 2, roundedCorners: false };
  assert.deepEqual([...decorationWrites(yours).values()], ["org.tide.decoration", "all", "24", "2", "false"]);
});

test("without it, KWin keeps the decoration it has", () => {
  assert.equal(decorationWrites(null).size, 0);
});

test("the decoration's settings aren't written again", () => {
  const config = {
    "kwinrc org.kde.kdecoration2 library": "org.tide.decoration",
    "kwinrc tide-decoration Shadows": "focused",
    "kwinrc tide-decoration ShadowSize": "12",
  };
  assert.deepEqual([...decorationWrites(APPEARANCE, config).keys()],
    ["tide-decoration ShadowSize", "tide-decoration BorderWidth", "tide-decoration RoundedCorners"]);
});

test("the Borders settings are appearance.json's, then appearance.local.json's, then tide's defaults", () => {
  assert.deepEqual(appearance([["appearance.json", null], ["appearance.local.json", null]]),
    { settings: { shadows: "focused", shadowSize: 16, borderWidth: 0, roundedCorners: true }, errors: [] });
  const found = appearance([
    ["appearance.json", '{"shadows": "all", "shadowSize": 8, "mode": "sun"}'],
    ["appearance.local.json", '{"shadowSize": 24, "borderWidth": 2, "roundedCorners": false}'],
  ]);
  assert.deepEqual(found, { settings: { shadows: "all", shadowSize: 24, borderWidth: 2, roundedCorners: false }, errors: [] });
});

test("a Borders setting that makes no sense is named, and keeps its default", () => {
  const found = appearance([
    ["appearance.json", '{"shadows": "active", "shadowSize": 33, "borderWidth": 1.5, "roundedCorners": "yes"}'],
    ["appearance.local.json", "{"],
  ]);
  assert.deepEqual(found.settings, APPEARANCE);
  assert.equal(found.errors.length, 5);
  assert.match(found.errors[0], /^appearance\.json: shadows must be one of "none", "floating", "focused", "all"$/);
  assert.match(found.errors[1], /^appearance\.json: shadowSize must be a whole number from 0 to 32$/);
  assert.match(found.errors[2], /^appearance\.json: borderWidth must be a whole number from 0 to 16$/);
  assert.match(found.errors[3], /^appearance\.json: roundedCorners must be true or false$/);
  assert.match(found.errors[4], /^appearance\.local\.json: /);
  assert.deepEqual(appearance([["appearance.json", "[]"]]).errors, ["appearance.json: expected an object of settings"]);
});

test("the decoration counts as installed in your own Qt plugins, QT_PLUGIN_PATH's or Qt's", () => {
  const at = (dir) => (path) => path === `${dir}/org.kde.kdecoration3/org.tide.decoration.so`;
  assert.ok(decorationInstalled({}, "/home/you", [], at("/home/you/.local/lib/qt6/plugins")));
  assert.ok(decorationInstalled({ QT_PLUGIN_PATH: "/a:/b" }, "/home/you", [], at("/b")));
  assert.ok(decorationInstalled({}, "/home/you", ["/usr/lib/qt6/plugins"], at("/usr/lib/qt6/plugins")));
  assert.ok(!decorationInstalled({ QT_PLUGIN_PATH: "" }, "/home/you", ["/usr/lib/qt6/plugins"], () => false));
});

test("the lock screen gets the desktop's image, and nothing without one", () => {
  assert.deepEqual(lockWallpaper("file:///pictures/sea.jpg"), [
    { file: "kscreenlockerrc", groups: ["Greeter"], key: "WallpaperPlugin", value: "org.kde.image" },
    { file: "kscreenlockerrc", groups: ["Greeter", "Wallpaper", "org.kde.image", "General"], key: "Image", value: "file:///pictures/sea.jpg" },
  ]);
  assert.deepEqual(lockWallpaper(""), []);
});

test("the shortcuts it writes go to kdeshortcut.py as batch lines, the rest don't", () => {
  const lines = batchLines([
    { file: "kglobalshortcutsrc", group: "kwin", key: "Walk Through Windows", value: "none,Alt+Tab\tMeta+Tab,Walk Through Windows" },
    { file: "kglobalshortcutsrc", group: "kwin", key: "tide-previous-layout", value: "Meta+\\,,Meta+\\,,tide: Previous layout" },
    { file: "kglobalshortcutsrc", group: "kwin", key: "Walk Through Windows of Current Application", value: "Alt+`,Alt+`\tMeta+`,Walk Through Windows of Current Application" },
    { file: "kwinrc", group: "Windows", key: "FocusStealingPreventionLevel", value: "2" },
  ]);
  assert.equal(lines, [
    "kwin\tWalk Through Windows\tnone\tWalk Through Windows\n",
    "kwin\ttide-previous-layout\tMeta+,\ttide: Previous layout\n",
    "kwin\tWalk Through Windows of Current Application\tAlt+`\tWalk Through Windows of Current Application\n",
  ].join(""));
});

test("the batch has the shortcuts set by an earlier run too", () => {
  const config = {};
  for (const w of plan((file, group, key) => PLASMA[`${file} ${group} ${key}`] ?? null)) {
    config[`${w.file} ${w.group} ${w.key}`] = w.value;
  }
  const read = (file, group, key) => config[`${file} ${group} ${key}`] ?? PLASMA[`${file} ${group} ${key}`] ?? null;
  const lines = batchLines(shortcutEntries(read));
  assert.equal(plan(read).filter((w) => w.file === "kglobalshortcutsrc").length, 0);
  assert.match(lines, /^kwin\tWalk Through Windows\tnone\tWalk Through Windows$/m);
  assert.match(lines, /^kwin\ttide-zoom\tAlt\+Tab\ttide: /m);
  assert.match(lines, /^kwin\ttide-go-1\tMeta\+F1\ttide: Go to workspace 1$/m);
});

test("the batch releases a key a former default held, so the session lets it go now", () => {
  const before = { ...PLASMA, "kglobalshortcutsrc kwin tide-restore": "Meta+Down,none,tide: Restore the window" };
  const config = { ...before };
  for (const w of plan((file, group, key) => before[`${file} ${group} ${key}`] ?? null)) {
    config[`${w.file} ${w.group} ${w.key}`] = w.value;
  }
  const lines = batchLines(shortcutEntries((file, group, key) => config[`${file} ${group} ${key}`] ?? null));
  assert.match(lines, /^kwin\ttide-restore\tnone\ttide: Restore the window$/m);
  assert.match(lines, /^kwin\ttide-focus-below\tMeta\+Down\ttide: /m);
});

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// What `node <script> --dry-run` prints, with stubs for KDE's tools: a
// kreadconfig6 that finds nothing set, and a gdbus with no Plasma to ask.
function dryRun(script) {
  const bin = mkdtempSync(join(tmpdir(), "tide-kde-setup-bin-"));
  try {
    for (const [tool, status] of [["kreadconfig6", 0], ["gdbus", 1]]) {
      writeFileSync(join(bin, tool), `#!/bin/sh\nexit ${status}\n`);
      chmodSync(join(bin, tool), 0o755);
    }
    return execFileSync(process.execPath, [script, "--dry-run"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

test("setup runs from a checkout whose path has a space", () => {
  const dir = mkdtempSync(join(tmpdir(), "tide kde setup-"));
  try {
    for (const part of ["scripts", "src"]) cpSync(join(ROOT, part), join(dir, part), { recursive: true });
    assert.match(dryRun(join(dir, "scripts", "setup.mjs")), /^kwinrc \[Plugins\] tideEnabled=true$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("setup runs from a checkout reached through a link", () => {
  const dir = mkdtempSync(join(tmpdir(), "tide-kde-setup-"));
  try {
    symlinkSync(ROOT, join(dir, "link"));
    assert.match(dryRun(join(dir, "link", "scripts", "setup.mjs")), /^kwinrc \[Plugins\] tideEnabled=true$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A KWin over D-Bus that has the scripts in `loaded`, and numbers the next
// one `next`, keeping each call made of it. A script that `throws` is
// deleted as it runs, as KWin does.
function fakeKWin(loaded = [], next = 3, throws = false) {
  const calls = [];
  const call = (dest, path, method, ...args) => {
    calls.push([dest, path, method, ...args].join(" "));
    if (method === "org.kde.kwin.Scripting.isScriptLoaded") return loaded.includes(args[0]);
    if (method === "org.kde.kwin.Scripting.loadScript") {
      if (loaded.includes(args[1])) return -1;
      loaded.push(args[1]);
      return next;
    }
    if (method === "org.kde.kwin.Script.run" && path === `/Scripting/Script${next}`) {
      if (throws) loaded.splice(loaded.indexOf("tide"), 1);
      return undefined;
    }
    throw new Error(`unexpected call: ${calls.at(-1)}`);
  };
  return { call, calls };
}

test("tide's script starts in this session, and is run before setup returns", () => {
  const kwin = fakeKWin();
  assert.equal(startScript(kwin.call, "/data/kwin/scripts/tide/contents/code/main.js"), "started");
  assert.deepEqual(kwin.calls.slice(1), [
    "org.kde.KWin /Scripting org.kde.kwin.Scripting.loadScript /data/kwin/scripts/tide/contents/code/main.js tide",
    "org.kde.KWin /Scripting/Script3 org.kde.kwin.Script.run",
    "org.kde.KWin /Scripting org.kde.kwin.Scripting.isScriptLoaded tide",
  ]);
});

test("tide's script that throws as it starts is reported", () => {
  assert.equal(startScript(fakeKWin([], 3, true).call, "/data/main.js"), "failed");
});

test("tide's script already running is left as it is", () => {
  const kwin = fakeKWin(["tide"]);
  assert.equal(startScript(kwin.call, "/data/main.js"), "running");
  assert.equal(kwin.calls.length, 1, kwin.calls.join("\n"));
});

test("tide's script not installed isn't started", () => {
  const kwin = fakeKWin();
  assert.equal(startScript(kwin.call, null), "missing");
  assert.equal(kwin.calls.length, 1, kwin.calls.join("\n"));
});

test("a D-Bus call's arguments reach gdbus as quoted strings, backslashes and all", () => {
  assert.deepEqual(gdbusArgs("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", ["/a b/main.js", 'x = "\\n";\n']), [
    "call", "--session", "--dest", "org.kde.KWin", "--object-path", "/Scripting",
    "--method", "org.kde.kwin.Scripting.loadScript", '"/a b/main.js"', '"x = \\"\\\\n\\";\\n"',
  ]);
});

test("a reply gdbus prints is read back as its value", () => {
  assert.equal(gdbusValue("(true,)\n"), true);
  assert.equal(gdbusValue("(false,)"), false);
  assert.equal(gdbusValue("(3,)"), 3);
  assert.equal(gdbusValue("(-1,)"), -1);
  assert.equal(gdbusValue("()\n"), undefined);
  assert.equal(gdbusValue("('file:///home/a b/w.png',)"), "file:///home/a b/w.png");
  assert.equal(gdbusValue(`("it's \\"x\\"\\n\\\\ \\u00e9",)`), 'it\'s "x"\n\\ \u00e9');
  assert.throws(() => gdbusValue("Error: no such name"));
});

test("tide's script is found where kpackagetool6 puts it, the user's own first", () => {
  const user = "/home/u/.local/share/kwin/scripts/tide/contents/code/main.js";
  const system = "/usr/share/kwin/scripts/tide/contents/code/main.js";
  const has = (...paths) => (p) => paths.includes(p);
  assert.equal(scriptPath({}, "/home/u", has(user, system)), user);
  assert.equal(scriptPath({}, "/home/u", has(system)), system);
  assert.equal(scriptPath({ XDG_DATA_HOME: "/x" }, "/home/u", has("/x/kwin/scripts/tide/contents/code/main.js")),
    "/x/kwin/scripts/tide/contents/code/main.js");
  assert.equal(scriptPath({}, "/home/u", has()), null);
});
