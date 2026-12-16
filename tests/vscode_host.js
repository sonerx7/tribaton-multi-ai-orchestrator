// Run only in an isolated VS Code extension development host.
"use strict";
const vscode = require("vscode");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

exports.run = async () => {
  const folder = process.env.TRIBATON_HOME;
  assert.ok(folder && fs.existsSync(path.join(folder, "test-host.marker")), "Missing disposable test home");
  const extension = vscode.extensions.getExtension("sonerx7.tribaton");
  assert.ok(extension, "Extension unavailable");
  await extension.activate();
  assert.ok(extension.isActive);
  const commands = await vscode.commands.getCommands(true);
  const names = ["turnOn", "turnOff", "pendingMenu", "toggle", "menu", "select", "follow", "dashboard", "settings",
                 "install", "refresh"];
  for (const command of names) {
    assert.ok(commands.includes("tribaton." + command), command);
  }
  const version = await vscode.commands.executeCommand("tribaton.refresh");
  assert.ok(/^\d+\.\d+\.\d+$/.test(String(version)), "Unexpected backend version");  // core and extension version apart
  fs.writeFileSync(path.join(folder, "result.json"), JSON.stringify({version, commands:names.length, active:true}));
};
