import { execFile } from "node:child_process"
import { win32 } from "node:path"
import { promisify } from "node:util"

import { createChildEnvironment } from "../process/environment.ts"
import { powershell } from "../terminals/powershell.ts"

// Mirror LauncherConfiguration.StandardEnvironment. A development daemon may
// also have unrelated credentials or Node settings in its parent environment.
const desktopKeys = [
  "SystemRoot", "windir", "SystemDrive", "ComSpec", "Path", "PATHEXT", "TEMP", "TMP",
  "USERNAME", "USERDOMAIN", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "HOME", "APPDATA",
  "LOCALAPPDATA", "ProgramData", "ALLUSERSPROFILE", "ProgramFiles", "ProgramFiles(x86)",
  "ProgramW6432", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432",
  "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "OS", "PUBLIC", "PSModulePath",
]

export function desktopEnvironment(source: NodeJS.ProcessEnv) {
  const inherited = new Map(
    Object.entries(createChildEnvironment(source)).map(([key, value]) => [key.toUpperCase(), value])
  )
  const env: Record<string, string | undefined> = {}
  for (const key of desktopKeys) {
    const value = inherited.get(key.toUpperCase())
    if (value) env[key] = value
  }
  const root = env.SystemRoot || env.windir || "C:\\Windows"
  env.SystemRoot = root
  env.windir ||= root
  env.SystemDrive ||= win32.parse(root).root.slice(0, 2)
  const system32 = win32.join(root, "System32")
  env.ComSpec ||= win32.join(system32, "cmd.exe")
  const paths = env.Path?.split(";") ?? []
  if (!paths.some((path) => path.toUpperCase() === system32.toUpperCase()))
    env.Path = [...paths, system32].join(";")
  const extensions = env.PATHEXT?.toUpperCase().split(";") ?? []
  if (!extensions.includes(".EXE"))
    env.PATHEXT = ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC"
  else
    for (const ext of [".COM", ".BAT", ".CMD"])
      if (!extensions.includes(ext)) env.PATHEXT += ";" + ext
  // Next requires NODE_ENV in its own runtime, but this child must omit it.
  return env as NodeJS.ProcessEnv
}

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
$target = $env:DEVSTATION_DESKTOP_TARGET
$argument = [string]$env:DEVSTATION_DESKTOP_ARGUMENT
$env:DEVSTATION_DESKTOP_TARGET = $null
$env:DEVSTATION_DESKTOP_ARGUMENT = $null
$shell.ShellExecute($target, $argument, $env:SystemRoot, 'open', 1)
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
          ...desktopEnvironment(process.env),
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
