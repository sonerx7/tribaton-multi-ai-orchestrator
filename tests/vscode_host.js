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
  for (const command of ["menu", "select", "toggle", "settings", "refresh"]) {
    assert.ok(commands.includes("tribaton." + command), command);
  }
  const version = await vscode.commands.executeCommand("tribaton.refresh");
  assert.equal(version, extension.packageJSON.version, "Unexpected backend version");
  fs.writeFileSync(path.join(folder, "result.json"), JSON.stringify({version, commands:5, active:true}));
};
