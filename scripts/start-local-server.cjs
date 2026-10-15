/* eslint-disable @typescript-eslint/no-require-imports -- Local Windows launcher. */
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const [directory, logPrefix] = process.argv.slice(2);
const output = fs.openSync(`${logPrefix}-stdout.log`, "a");
const errors = fs.openSync(`${logPrefix}-stderr.log`, "a");
const child = spawn(process.env.ComSpec, ["/d", "/c", `call "${path.join(directory, "server.bat")}"`], {
  cwd: directory, detached: true, windowsHide: true, windowsVerbatimArguments: true, stdio: ["ignore", output, errors],
});
child.on("error", error => { console.error(error.message); process.exitCode = 1; });
child.unref();
fs.closeSync(output);
fs.closeSync(errors);
