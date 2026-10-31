const { execFileSync } = require("node:child_process");

// A PID can be reused after the server exits. Keep uncertain cases locked.
function leaseProcessAlive(pid, expiresAt) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); }
  catch (error) { if (error.code === "ESRCH") return false; }
  if (process.platform !== "win32" || expiresAt >= Date.now()) return true;
  try {
    const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `$ErrorActionPreference = 'Stop'; $leaseProcess = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($null -eq $leaseProcess) { 'missing' } else { ([DateTimeOffset]$leaseProcess.CreationDate).ToUnixTimeMilliseconds() }`,
    ], { encoding: "utf8", windowsHide: true, timeout: 5000 }).trim();
    if (output === "missing") return false;
    const startedAt = Number(output);
    // A process created after the last lease expired cannot be the old server.
    return !output || !Number.isFinite(startedAt) || startedAt <= expiresAt;
  } catch { return true; }
}

module.exports = { leaseProcessAlive };
