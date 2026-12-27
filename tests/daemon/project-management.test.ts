import { test } from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { mkdir, writeFile, readFile, rm } from "node:fs/promises"
import { Hono } from "hono"
import { createTemporaryProjectDirectory } from "./project-fixture.ts"
import { openSqliteFixture } from "../persistence/sqlite-fixture.ts"
import { ProcessManager } from "../../daemon/src/process/manager.ts"
import { TerminalManager } from "../../daemon/src/terminals/manager.ts"
import { registerProjectRoutes } from "../../daemon/src/routes/projects.ts"
import { registerWorkspaceRoutes } from "../../daemon/src/routes/workspace-import.ts"
import { registerSourceControl } from "../../daemon/src/routes/source-control.ts"
import {
  workspacePreviewResponseSchema,
  workspaceImportSchema,
} from "../../lib/contracts/workspace-import.ts"
import {
  initial,
  selection,
  errors,
} from "../../lib/projects/workspace-draft.ts"
import { projectState } from "../../lib/persistence/project-change.ts"
import { changeProject } from "../../daemon/src/services/project-change.ts"

test("Workspace drafts preserve workers, exclude nested Tauri, libraries and docs, and reject conflicting branch targets", async (t) => {
  const root = await createTemporaryProjectDirectory("Desktop ")
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const directory of [".", "src-tauri", "docs", "lib"]) {
    const folder = path.join(root, directory)
    await mkdir(folder, { recursive: true })
    await writeFile(
      path.join(folder, "package.json"),
      JSON.stringify(
        directory === "lib"
          ? { name: "library" }
          : { scripts: { dev: "node server.js", worker: "node worker.js" } }
      )
    )
  }
  const app = new Hono()
  registerWorkspaceRoutes(app)
  const response = await app.request("/workspace-scans", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rootPath: root }),
  })
  const preview = workspacePreviewResponseSchema.parse(
    await response.json()
  ).data
  const draft = initial(preview)
  assert.ok(
    draft.rows.some((r) => r.selected && r.config.category === "WORKER")
  )
  assert.ok(
    draft.rows.some((r) => r.app?.directory === "src-tauri" && !r.selected)
  )
  assert.ok(
    !draft.rows.some((r) => ["library", "documentation"].includes(r.app!.kind))
  )
  const row = draft.rows[0]
  row.config.executable = "pnpm"
  row.selected = false
  assert.ok(
    !selection(draft)
      .applications.flatMap((a) => a.services)
      .some((s) => s.suggestionId === row.id)
  )
  row.selected = true
  assert.equal(
    selection(draft).applications[0].services[0].configuration.executable,
    "pnpm"
  )
  row.config.configuredPort = 65536
  assert.ok(errors(draft, row).configuredPort)
  row.config.configuredPort = null
  const repository = crypto.randomUUID()
  const input = {
    ...selection(draft),
    project: { name: "Project", rootPath: root },
  }
  workspaceImportSchema.parse(input)
  assert.ok(
    !workspaceImportSchema.safeParse({
      ...input,
      branches: [
        { repository, target: "main" },
        { repository, target: "feature" },
      ],
    }).success
  )
})

test("Saved branches survive a new manager, protect edits and active peers, and removal stops owned services without touching files", async (t) => {
  const db = await openSqliteFixture(t)
  const root = await createTemporaryProjectDirectory("Branch ")
  t.after(() => rm(root, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "core.hooksPath=NUL",
        ...args,
      ],
      {
        cwd: root,
        stdio: "pipe",
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "NUL",
        },
      }
    )
      .toString()
      .trim()
  git("init", "-q", "--template=", "-b", "main")
  git("commit", "--allow-empty", "-qm", "initial")
  git("branch", "review")
  const project = await db.project.create({
    data: {
      rootPath: root,
      normalizedRootPath: root.toLowerCase(),
      name: "Project",
      services: {
        create: ["Web", "Worker"].map((name) => ({
          name,
          workingDirectory: root,
          category: "CUSTOM" as const,
          executable: process.execPath,
          arguments: ["-e", "setInterval(()=>{},1000)"],
        })),
      },
    },
    include: { services: true },
  })
  const projectId = project.id
  const [web, worker] = project.services
  const manager = new ProcessManager()
  const terminals = new TerminalManager()
  t.after(async () => {
    await manager.shutdown()
  })
  const app = new Hono()
  registerProjectRoutes(app, terminals, manager)
  registerSourceControl(app, manager)
  const send = (body: unknown, remove = false) =>
    app.request(remove ? "/projects/" + projectId : "/source-control", {
      method: remove ? "DELETE" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  const prefer = async (target: string) => {
    const repo = (await (await send({ action: "status", projectId })).json())
      .data.repositories[0]
    const result = await send({
      action: "prefer",
      projectId,
      target,
      revision: repo.revision,
      repository: repo.id,
    })
    assert.equal(result.status, 200)
    assert.equal((await result.json()).data.repositories[0].preferred, target)
  }
  await prefer("review")
  const file = path.join(root, ".env")
  await writeFile(file, "fixture")
  await assert.rejects(manager.start(projectId, web.id), {
    code: "BRANCH_UNAVAILABLE",
  })
  assert.equal(await readFile(file, "utf8"), "fixture")
  assert.equal(git("branch", "--show-current"), "main")
  await rm(file)
  const restarted = new ProcessManager()
  t.after(async () => {
    await restarted.shutdown()
  })
  await restarted.start(projectId, web.id)
  assert.equal(git("branch", "--show-current"), "review")
  await restarted.stop(projectId, web.id)
  await manager.start(projectId, web.id)
  await prefer("main")
  await assert.rejects(manager.start(projectId, worker.id), {
    code: "BRANCH_UNAVAILABLE",
  })
  assert.equal(git("branch", "--show-current"), "review")
  await writeFile(file, "retained")
  const confirmation = { keyword: "REMOVE", rootPath: root, serviceCount: 2 }
  assert.equal(
    (await send({ ...confirmation, keyword: "remove" }, true)).status,
    400
  )
  assert.equal(
    (await send({ ...confirmation, serviceCount: 1 }, true)).status,
    409
  )
  assert.equal(manager.activeCount(), 1)
  const before = await projectState(projectId)
  await assert.rejects(
    changeProject(
      projectId,
      {
        withBranchSwitch: manager.withBranchSwitch.bind(manager),
        stop: async () => {
          throw new Error()
        },
        workload: manager.workload.bind(manager),
      },
      terminals,
      async () => [web.id],
      async () => assert.fail()
    ),
    { code: "PROJECT_HAS_SERVICES" }
  )
  assert.equal((await projectState(projectId)).revision, before.revision)
  assert.equal((await send(confirmation, true)).status, 200)
  assert.equal(manager.activeCount(), 0)
  assert.equal(await db.service.count(), 0)
  assert.equal(await db.workspaceImport.count(), 0)
  assert.equal(await readFile(file, "utf8"), "retained")
  assert.equal(git("branch", "--show-current"), "review")
})

test("Directory review rejects stale plans, rolls back failed moves and keeps compatible encrypted configuration", async (t) => {
  const db = await openSqliteFixture(t)
  const root = await createTemporaryProjectDirectory("Relocate ")
  t.after(() => rm(root, { recursive: true, force: true }))
  const old = path.join(root, "old"),
    next = path.join(root, "next")
  await mkdir(path.join(old, "gone"), { recursive: true })
  await mkdir(next)
  await writeFile(path.join(old, "gone", ".env"), "unchanged")
  const manager = new ProcessManager()
  const app = new Hono()
  registerWorkspaceRoutes(app, new TerminalManager(), manager)
  const post = (endpoint: string, body: unknown) =>
    app.request("/workspace-" + endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  const scan = async (rootPath: string, moveFrom?: string) =>
    workspacePreviewResponseSchema.parse(
      await (await post("scans", { rootPath, moveFrom })).json()
    ).data
  const preview = await scan(old)
  const data = await post("imports", {
    ...selection(initial(preview)),
    project: { name: "Moving", rootPath: old },
    manualServices: [
      {
        name: "Keep",
        category: "CUSTOM",
        workingDirectory: old,
        executable: "node",
      },
      {
        name: "Missing",
        category: "CUSTOM",
        workingDirectory: path.join(old, "gone"),
        executable: "node",
      },
    ],
    settings: [
      {
        name: "Keep",
        profile: true,
        environment: "DEVELOPMENT",
        variables: {
          revision: 0,
          rows: [
            {
              key: "FIXTURE",
              value: "fixture value",
              sensitive: true,
              locked: false,
            },
          ],
        },
      },
    ],
  })
  assert.equal(data.status, 201)
  const id = (await data.json()).data.id
  const variable = await db.serviceEnvironmentVariable.findFirstOrThrow()
  assert.ok(!variable.encryptedValue.includes("fixture value"))
  const plan = async () => {
    const draft = initial(await scan(next, id))
    assert.equal(
      draft.preview.move?.services.find((s) => s.name === "Missing")?.directory,
      null
    )
    draft.confirmed = true
    return { ...selection(draft), project: { name: "Moving", rootPath: next } }
  }
  const first = await plan()
  assert.equal(
    (await post("imports", { ...first, move: undefined })).status,
    409
  )
  await db.project.update({ where: { id }, data: { description: "Updated" } })
  assert.equal((await post("imports", first)).status, 409)
  const current = await plan()
  await db.$executeRawUnsafe(
    "CREATE TRIGGER reject_move BEFORE UPDATE ON Project BEGIN SELECT RAISE(ABORT, 'fixture'); END"
  )
  assert.equal((await post("imports", current)).status, 503)
  assert.equal((await projectState(id)).project.rootPath, old)
  assert.equal(await db.service.count(), 2)
  await db.$executeRawUnsafe("DROP TRIGGER reject_move")
  assert.equal((await post("imports", current)).status, 201)
  assert.equal(await db.service.count(), 1)
  assert.equal((await db.service.findFirstOrThrow()).workingDirectory, next)
  assert.equal(await db.runProfile.count(), 1)
  assert.deepEqual(
    await db.serviceEnvironmentVariable.findFirstOrThrow(),
    variable
  )
  assert.equal(
    await readFile(path.join(old, "gone", ".env"), "utf8"),
    "unchanged"
  )
})
