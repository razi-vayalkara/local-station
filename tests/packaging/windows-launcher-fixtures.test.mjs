import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { lstat, mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  closeFixtureBrowser,
  removeSmokeDirectories,
  withSmokeCleanup,
} from "../../scripts/windows-launcher-fixtures.mjs"
import { powershell, ProcessTimeoutError, run } from "../../scripts/windows-package-process.mjs"

test("browser cleanup retries only an expired graceful helper with the original stamp", async () => {
  const stamp = { pid: 123, created: "12345678901234567", image: "C:\\fixture\\chrome.exe" }
  const attempts = []
  await closeFixtureBrowser(stamp, true, async (executable, args, options) => {
    assert.equal(executable, powershell)
    assert.equal(options.timeout, 16_000)
    assert.equal(options.env.DEVSTATION_FIXTURE_BROWSER_PID, String(stamp.pid))
    assert.equal(options.env.DEVSTATION_FIXTURE_BROWSER_CREATED, stamp.created)
    assert.equal(options.env.DEVSTATION_FIXTURE_BROWSER_IMAGE, stamp.image)
    attempts.push(options.env.DEVSTATION_FIXTURE_BROWSER_GRACEFUL)
    if (attempts.length === 1) throw new ProcessTimeoutError(powershell, options.timeout)
    return "exit-verified"
  })
  assert.deepEqual(attempts, ["1", "0"])

  const denied = new Error("Identity access denied")
  let calls = 0
  await assert.rejects(closeFixtureBrowser(stamp, true, async () => {
    calls++
    throw denied
  }), error => error === denied)
  assert.equal(calls, 1)

  calls = 0
  await assert.rejects(closeFixtureBrowser(stamp, true, async () => {
    calls++
    throw new ProcessTimeoutError(powershell, 16_000)
  }), error => error instanceof AggregateError && error.errors.length === 2)
  assert.equal(calls, 2)
})

test("process runner reports a real deadline as a typed timeout", { skip: process.platform !== "win32", timeout: 10_000 }, async () => {
  await assert.rejects(
    run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeout: 200 }),
    error => error instanceof ProcessTimeoutError && /timed out after 200ms/.test(error.message)
  )
})

test("verified timeout fallback refuses a changed process stamp and closes only the owned fixture", { skip: process.platform !== "win32", timeout: 35_000 }, async (t) => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    windowsHide: true,
    stdio: "ignore",
  })
  const exited = once(child, "exit")
  exited.catch(() => undefined)
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
  })
  await once(child, "spawn")
  const stamp = JSON.parse(await run(powershell,
    ["-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop'; $p=Get-Process -Id ([int]$env:DEVSTATION_TEST_PID); @{pid=$p.Id; created=$p.StartTime.ToUniversalTime().ToFileTimeUtc().ToString(); image=$p.Path}|ConvertTo-Json -Compress"],
    { capture: true, env: { ...process.env, DEVSTATION_TEST_PID: String(child.pid) } }
  ))
  const timeoutThenRun = async (executable, args, options) => {
    if (options.env.DEVSTATION_FIXTURE_BROWSER_GRACEFUL === "1")
      throw new ProcessTimeoutError(executable, options.timeout)
    return run(executable, args, options)
  }
  await closeFixtureBrowser({ ...stamp, created: "1" }, true, timeoutThenRun)
  assert.equal(child.exitCode, null, "A mismatched stamp must not kill the process")
  assert.equal(child.signalCode, null)
  await closeFixtureBrowser(stamp, true, timeoutThenRun)
  await exited
})

test("smoke cleanup preserves the original test failure and the cleanup failure", async () => {
  const primary = new Error("Warm launcher exited before readiness")
  const teardown = new Error("Fixture directory remained locked")
  const fail = (error) => () => {
    throw error
  }
  let cleaned = false

  await assert.rejects(
    withSmokeCleanup(fail(primary), () => {
      cleaned = true
    }),
    (error) => error === primary
  )
  assert.equal(cleaned, true)
  await assert.rejects(
    withSmokeCleanup(() => undefined, fail(teardown)),
    (error) => error === teardown
  )
  await assert.rejects(
    withSmokeCleanup(fail(primary), fail(teardown)),
    (error) => {
      assert(error instanceof AggregateError)
      assert.equal(error.errors.length, 2)
      assert.equal(error.errors[0], primary)
      assert.equal(error.errors[1], teardown)
      return true
    }
  )
})

test(
  "a locked nested file reports a bounded sharing failure and never counts as removed",
  { skip: process.platform !== "win32", timeout: 20_000 },
  async (t) => {
    const temp = await realpath(tmpdir())
    const workspace = await mkdtemp(join(temp, "devstation-launcher-smoke-"))
    const nested = join(workspace, "Browser", "Default", "Cache")
    const locked = join(nested, "held")
    await mkdir(nested, { recursive: true })
    const holder = spawn(
      powershell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; " +
          "$file=[IO.File]::Open($env:DEVSTATION_TEST_LOCK,'CreateNew','ReadWrite','ReadWrite'); " +
          "try { Write-Output 'ready'; Start-Sleep -Seconds 30 } finally { $file.Dispose() }",
      ],
      {
        env: { ...process.env, DEVSTATION_TEST_LOCK: locked },
        windowsHide: true,
        stdio: ["ignore", "pipe", "inherit"],
      }
    )
    const exited = once(holder, "exit")
    exited.catch(() => undefined)
    async function release() {
      if (holder.exitCode === null && holder.signalCode === null) holder.kill()
      await exited
    }
    t.after(async () => {
      await release()
      await rm(workspace, { force: true, recursive: true })
    })
    const [ready] = await once(holder.stdout, "data", {
      signal: AbortSignal.timeout(10_000),
    })
    assert.match(String(ready), /ready/)

    const scope = { local: temp, temp, workspace, fixtures: [] }
    const start = performance.now()
    await assert.rejects(removeSmokeDirectories(scope), (error) => {
      assert(error instanceof AggregateError)
      assert.equal(error.errors.length, 1)
      assert.match(
        error.errors[0].message,
        /^Directory cleanup workspace: remove failed with (?:EPERM|EBUSY|ENOTEMPTY) after \d+ ms$/
      )
      return true
    })
    assert(performance.now() - start < 6000)
    assert((await lstat(locked)).isFile())
    assert.equal(holder.exitCode, null)

    await release()
    await removeSmokeDirectories(scope)
    await assert.rejects(lstat(workspace), { code: "ENOENT" })
  }
)
