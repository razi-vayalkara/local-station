import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"

import {
  desktopEnvironment,
  launchOnDesktop,
} from "../../daemon/src/services/desktop-launch.ts"
import { powershell } from "../../daemon/src/terminals/powershell.ts"

test("repairs missing and incomplete Windows shell settings without forwarding credentials", () => {
  for (const pathext of [undefined, ".CPL", ".EXE;.CUSTOM"]) {
    const env = desktopEnvironment({
      NODE_ENV: "production",
      systemroot: "D:\\Windows",
      PATH: "D:\\Tools",
      pathext,
      daemon_auth_token: "fixture",
      DEVSTATION_DATABASE_URL: "fixture",
      DATABASE_URL: "fixture",
      API_TOKEN: "fixture",
    })
    assert.equal(env.ComSpec, "D:\\Windows\\System32\\cmd.exe")
    assert.equal(env.Path, "D:\\Tools;D:\\Windows\\System32")
    for (const ext of [".COM", ".EXE", ".BAT", ".CMD"])
      assert.ok(env.PATHEXT?.split(";").includes(ext))
    if (pathext === ".EXE;.CUSTOM") assert.ok(env.PATHEXT?.includes(".CUSTOM"))
    assert.equal(env.NODE_ENV, undefined)
    assert.ok(!Object.values(env).includes("fixture"))
  }
})

test(
  "Windows desktop launch gives Cursor terminals a usable PowerShell environment",
  {
    skip: process.platform !== "win32",
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "local-station-editor-"))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const result = join(dir, "probe.json")
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$probe = @{
  extensions = $env:PATHEXT
  cmd = $env:ComSpec
  system32 = ($env:Path -split ';') -contains "$env:SystemRoot\System32"
  production = $env:NODE_ENV -eq 'production'
  leaked = [bool]($env:DAEMON_AUTH_TOKEN -or $env:DEVSTATION_DATABASE_URL -or $env:DATABASE_URL -or $env:DEVSTATION_DESKTOP_TARGET -or $env:DEVSTATION_DESKTOP_ARGUMENT)
}
try {
  $probe.node = node -v
  $probe.echo = cmd /c echo ok
  $probe.npm = npm -v
} finally {
  [IO.File]::WriteAllText('${result.replaceAll("'", "''")}.tmp', ($probe | ConvertTo-Json))
  [IO.File]::Move('${result.replaceAll("'", "''")}.tmp', '${result.replaceAll("'", "''")}')
}
`
    const saved = process.env
    try {
      process.env = {
        ...saved,
        NODE_ENV: "production",
        DAEMON_AUTH_TOKEN: "fixture",
        DEVSTATION_DATABASE_URL: "fixture",
        DATABASE_URL: "fixture",
      }
      const encoded = Buffer.from(script, "utf16le").toString("base64")
      await launchOnDesktop(
        powershell,
        "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand " +
          encoded
      )
    } finally {
      process.env = saved
    }
    for (let i = 0; i < 150; i++) {
      const data = await readFile(result, "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error
      })
      if (data) {
        const probe = JSON.parse(data)
        assert.notEqual(probe.extensions, ".CPL")
        assert.match(probe.extensions, /(^|;)\.EXE(;|$)/i)
        assert.match(probe.cmd, /\\cmd\.exe$/i)
        assert.equal(probe.system32, true)
        assert.equal(probe.production, false)
        assert.equal(probe.leaked, false)
        assert.match(probe.node, /^v\d+\./)
        assert.equal(probe.echo, "ok")
        assert.match(probe.npm, /^\d+\./)
        return
      }
      await delay(100)
    }
    assert.fail("Desktop PowerShell probe did not finish")
  }
)
