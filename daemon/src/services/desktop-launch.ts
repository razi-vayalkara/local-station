import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { powershell } from "../terminals/powershell.ts"

// Launch from the interactive desktop so the target can outlive the daemon job.
const openOnDesktop = Buffer.from(
  `
$ErrorActionPreference = 'Stop'
# Avoid New-Object's implicit Utility module discovery on a cold runner.
[Console]::WriteLine('desktop-shell-create')
$shell = [Activator]::CreateInstance([Type]::GetTypeFromProgID('Shell.Application', $true))
[Console]::WriteLine('desktop-lookup')
try {
  $hwnd = 0
  $desktop = $shell.Windows().FindWindowSW(0, 0, 8, [ref]$hwnd, 1)
  $application = $desktop.Document.Application
  if ($null -ne $application) { $shell = $application }
} catch {
  # Desktop enumeration may be denied even when ShellExecute is available.
}
[Console]::WriteLine('desktop-execute')
$shell.ShellExecute($env:DEVSTATION_DESKTOP_TARGET, $env:DEVSTATION_DESKTOP_ARGUMENT, $env:SystemRoot, 'open', 1)
[Console]::WriteLine('desktop-returned')
[Environment]::Exit(0)
`,
  "utf16le"
).toString("base64")

export async function launchOnDesktop(target: string, argument = "") {
  if (process.platform !== "win32")
    throw new Error("Desktop launch requires Windows.")
  try {
    await promisify(execFile)(
      powershell,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-STA",
        "-EncodedCommand",
        openOnDesktop,
      ],
      {
        timeout: 10_000,
        maxBuffer: 32 * 1024,
        windowsHide: true,
        env: {
          SystemRoot: process.env.SystemRoot ?? "C:\\Windows",
          NODE_ENV: "production",
          DEVSTATION_DESKTOP_TARGET: target,
          DEVSTATION_DESKTOP_ARGUMENT: argument,
        },
      }
    )
  } catch (error) {
    // Report only fixed phase markers, never a target, argument or raw shell output.
    const failure = error as { stdout?: string; killed?: boolean }
    const phase =
      (failure.stdout ?? "")
        .split(/\r?\n/)
        .filter((line) =>
          [
            "desktop-shell-create",
            "desktop-lookup",
            "desktop-execute",
            "desktop-returned",
          ].includes(line)
        )
        .at(-1) ?? "powershell-start"
    throw new Error(
      `Windows desktop launch ${failure.killed ? "timed out" : "failed"} (${phase}).`
    )
  }
}
