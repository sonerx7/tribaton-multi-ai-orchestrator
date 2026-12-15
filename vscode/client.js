"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {execFile} = require("node:child_process");

function scriptPath(config) {
  const explicit = config.get("scriptPath");
  if (explicit) {
    if (!path.isAbsolute(explicit) || !fs.existsSync(explicit)) throw new Error("tribaton.scriptPath yolunu kontrol et.");
    return explicit;
  }
  const candidates = [path.join(os.homedir(), "Documents", "tribaton", "tribaton.py")];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const bin = path.join(dir, process.platform === "win32" ? "tribaton.cmd" : "tribaton");
    if (fs.existsSync(bin)) candidates.push(path.resolve(path.dirname(fs.realpathSync(bin)), "..", "tribaton.py"));
  }
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error("Tribaton bulunamadı. VS Code ayarlarında tribaton.scriptPath yolunu belirt.");
  return found;
}

// Invoke Python directly, never interpolate a chat ID into a shell command.
function invoke(config, args, input) {
  const script = scriptPath(config);
  const py = config.get("pythonPath");
  if (py && !path.isAbsolute(py)) throw new Error("tribaton.pythonPath için tam yol gerekli.");
  const launchers = py ? [[py]] : process.platform === "win32" ? [["python.exe"], ["py.exe", "-3"]] : [["python3"]];
  return new Promise((resolve, reject) => {
    function launch() {
      const [exe, ...flags] = launchers.shift();
      const child = execFile(exe, [...flags, "-I", script, ...args], {
        cwd: path.dirname(script), windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024
      }, (err, out, stderr) => {
        if (err && err.code === "ENOENT" && launchers.length) return launch();
        if (err) return reject(new Error(stderr.trim().slice(-400) || "Tribaton çağrısı başarısız. Python yolunu kontrol et."));
        resolve(out);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input ? JSON.stringify(input) : "");
    }
    launch();
  });
}

function selected(directory, id) {
  return directory?.chats.find(c => c.id === id);
}

function clean(s) {
  return String(s || "").replace(/\$\(|[\r\n\t\u202a-\u202e\u2066-\u2069]/g, " ").trim();
}

const profiles = {inherit: "Otomatik", economy: "Ekonomik", balanced: "Dengeli", quality: "Kalite"};

function mode(row) {
  const c = row.chat;
  if (!c.enabled) return "Kapalı";
  return profiles[c.profile === "inherit" ? row.defaultProfile : c.profile] || "Açık";
}

function describe(row) {
  return clean(row.title || row.project || row.id).slice(0, 75) + " · " + clean(row.id).slice(-8);
}

function command(row, patch, action) {
  return {...patch, session:row.id, revision:row.chat.revision, action,
    confirm:["force", "activate", "cancel"].includes(action)};
}

function belongs(folder, roots) {
  if (!folder || !path.isAbsolute(folder)) return false;
  return roots.some(root => {
    const rel = path.relative(root, folder);
    return !rel || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep));
  });
}

module.exports = {invoke, selected, profiles, mode, describe, clean, command, belongs};
