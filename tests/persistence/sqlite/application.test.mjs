import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { join } from "node:path"
import { readFileSync } from "node:fs"
import { initializeDevelopmentSqlite } from "../../../lib/persistence/sqlite-development.mjs"
import test from "node:test"
import Database from "better-sqlite3"
import { createDaemonApp } from "../../../daemon/src/app.ts"
import { validateDaemonEnvironment } from "../../../daemon/src/config/environment.ts"
import {
  connectApplicationDatabase,
  disconnectApplicationDatabase,
} from "../../../lib/persistence/application-database.ts"
import {
  makeSqliteBackup,
  migrateSqliteSchema,
  publishSqliteGeneration,
  restoreSqliteBackup,
  stageSqliteGeneration,
} from "../../../lib/persistence/sqlite-cutover.mjs"
import { createPrivateFixture, verifyPrivateFixture } from "./fixture.mjs"

for (const version of [1, 2, 3, 4]) test(`version ${version} development upgrade preserves manual registrations and is repeatable`, (t) => {
  const { root } = createPrivateFixture(t)
  const file = join(root, "upgrade.sqlite")
  const projectId = randomUUID()
  const serviceId = randomUUID()
  const before = new Database(file)
  try {
    before.exec(readFileSync("prisma/sqlite/migrations/20261211120000_foundation/migration.sql", "utf8"))
    before.prepare("INSERT INTO Project(id,name,rootPath,normalizedRootPath,updatedAt) VALUES (?, 'Manual', ?, ?, CURRENT_TIMESTAMP)").run(projectId, root, root.toLowerCase())
    before.prepare("INSERT INTO Service(id,projectId,name,category,workingDirectory,executable,updatedAt) VALUES (?, ?, 'Web', 'FRONTEND', ?, 'npm', CURRENT_TIMESTAMP)").run(serviceId,projectId,root)
    before.prepare("INSERT INTO ServicePreCommand(id,serviceId,position,executable) VALUES (?,?,0,'npm')").run(randomUUID(),serviceId)
    before.prepare("INSERT INTO ServiceEnvironmentVariable(id,serviceId,environment,key,normalizedKey,encryptedValue,position,updatedAt) VALUES (?,?,'TESTING','TEST','TEST','fixture',0,CURRENT_TIMESTAMP)").run(randomUUID(),serviceId)
    if (version >= 2) before.exec(readFileSync("prisma/sqlite/migrations/20261222120000_workspace_import/migration.sql", "utf8"))
    if (version >= 2) {
      before.prepare("INSERT INTO WorkspaceImport(projectId,requestId,requestDigest,revision,baseline) VALUES (?,?,'fixture','reviewed','{}')").run(projectId, randomUUID())
    }
    if (version >= 3) {
      before.exec(readFileSync("prisma/sqlite/migrations/20261222170000_run_profiles/migration.sql", "utf8"))
      before.prepare("INSERT INTO RunProfile(id,projectId,name,nameKey,configuration) VALUES (?,?,'Demo','demo','{}')").run(randomUUID(),projectId)
    }
    if (version === 4) before.exec(readFileSync("prisma/sqlite/migrations/20261227120000_full_stack/migration.sql", "utf8"))
    before.pragma("user_version = " + version)
  } finally {
    before.close()
  }
  initializeDevelopmentSqlite(file)
  initializeDevelopmentSqlite(file)
  const after = new Database(file, { fileMustExist: true })
  try {
    assert.equal(after.pragma("user_version", { simple: true }), 5)
    assert.deepEqual(after.prepare("SELECT icon, iconColor FROM Project").get(), { icon: null, iconColor: null })
    assert.equal(after.prepare("SELECT count(*) FROM RunProfile").pluck().get(), version >= 3 ? 1 : 0)
    assert.equal(after.prepare("SELECT name FROM Service WHERE projectId=?").pluck().get(projectId), "Web")
    assert.equal(after.prepare("SELECT revision FROM WorkspaceImport WHERE projectId=?").pluck().get(projectId), version >= 2 ? "reviewed" : undefined)
    assert.deepEqual(after.pragma("foreign_key_check"), [])
    assert.equal(after.prepare("SELECT category FROM Service WHERE id=?").pluck().get(serviceId), "FRONTEND")
    assert.equal(after.prepare("SELECT executable FROM ServicePreCommand WHERE serviceId=?").pluck().get(serviceId), "npm")
    assert.equal(after.prepare("SELECT encryptedValue FROM ServiceEnvironmentVariable WHERE serviceId=?").pluck().get(serviceId), "fixture")
    const change = after.prepare("UPDATE Service SET category=? WHERE id=?")
    for (const category of ["FULL_STACK", "BACKEND", "WORKER", "CUSTOM", "DATABASE", "FRONTEND"])
      assert.equal(change.run(category, serviceId).changes, 1)
    assert.throws(() => change.run("UNKNOWN", serviceId), /CHECK/)
    assert.throws(() => after.exec("UPDATE Service SET arguments='[1]'"), /must be strings/)
  } finally {
    after.close()
  }
})

test("authenticated daemon owns CRUD, ordered commands, revisions and restart of the selected SQLite generation", async (t) => {
  const live = createPrivateFixture(t)
  const backup = createPrivateFixture(t)
  const recovered = createPrivateFixture(t)
  const key = randomBytes(32).toString("base64")
  const token = randomBytes(32).toString("base64url")
  const identity = {
    installation: randomUUID(),
    generation: randomUUID(),
    sourceFingerprint: "f".repeat(64),
  }
  const options = {
    Database,
    root: live.root,
    key,
    identity,
    assertMaintenance: () => true,
    verifyPrivateStorage(root) {
      const fixture = [live, backup, recovered].find(
        (item) => item.root === root
      )
      assert.ok(fixture)
      verifyPrivateFixture(fixture.id)
      return true
    },
  }
  stageSqliteGeneration(options, {
    Project: [],
    Service: [],
    ServicePreCommand: [],
    ServiceEnvironmentVariable: [],
  })
  publishSqliteGeneration(options)
  migrateSqliteSchema(options)
  const environment = {
    DEVSTATION_DATABASE_MODE: "sqlite",
    DEVSTATION_LAUNCHER_MODE: "1",
    DEVSTATION_ENV_ENCRYPTION_KEY: key,
    DEVSTATION_SQLITE_ROOT: live.root,
    DEVSTATION_SQLITE_INSTALLATION: identity.installation,
    DEVSTATION_SQLITE_GENERATION: identity.generation,
    DEVSTATION_SQLITE_SOURCE: identity.sourceFingerprint,
    DATABASE_URL: undefined,
  }
  const prior = Object.fromEntries(
    Object.keys(environment).map((name) => [name, process.env[name]])
  )
  const select = (env) => {
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  select(environment)
  t.after(async () => {
    await disconnectApplicationDatabase()
    select(prior)
  })
  const config = validateDaemonEnvironment({
    DAEMON_URL: "http://127.0.0.1:7701",
    DAEMON_AUTH_TOKEN: token,
  })
  let app = createDaemonApp(config)
  const send = async (
    method,
    path,
    body,
    status = 200,
    authenticated = true
  ) => {
    const response = await app.request(path, {
      method,
      headers: {
        Host: config.expectedHost,
        ...(authenticated ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const result = await response.json()
    assert.equal(
      response.status,
      status,
      method + " " + path + " " + JSON.stringify(result)
    )
    return result.ok ? result.data : result.error
  }

  await connectApplicationDatabase()
  await send("GET", "/health/ready")
  await send(
    "POST",
    "/projects",
    { name: "Forbidden", rootPath: live.root },
    401,
    false
  )
  const project = await send(
    "POST",
    "/projects",
    { name: "SQLite fixture", rootPath: live.root },
    201
  )
  const projectPath = "/projects/" + project.id
  await send("PATCH", projectPath, { name: "Renamed project" })
  const collection = projectPath + "/services"
  const created = await send(
    "POST",
    collection,
    {
      name: "Fixture service",
      category: "FULL_STACK",
      workingDirectory: live.root,
      executable: "node.exe",
      arguments: ["main.js", "two words"],
      preCommands: [
        { executable: "node.exe", arguments: ["first.js"] },
        { executable: "node.exe", arguments: ["second.js"] },
      ],
      portStrategy: "MONITOR_ONLY",
    },
    201
  )
  const service = collection + "/" + created.id
  await send("PATCH", service, {
    preCommands: [...created.preCommands].reverse(),
  })
  const read = await send("GET", service)
  assert.equal(read.category, "FULL_STACK")
  assert.deepEqual(read.arguments, ["main.js", "two words"])
  assert.deepEqual(
    read.preCommands.map(({ arguments: args }) => args[0]),
    ["second.js", "first.js"]
  )

  const profile = service + "/environments/DEVELOPMENT"
  const payload = {
    revision: 0,
    rows: [
      { key: "FIXTURE", value: "secret value", locked: false, sensitive: true },
    ],
  }
  const attempts = await Promise.all(
    [1, 2].map(() =>
      app.request(profile, {
        method: "PUT",
        headers: {
          Host: config.expectedHost,
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      })
    )
  )
  assert.deepEqual(
    attempts.map((response) => response.status).sort(),
    [200, 409]
  )
  const saved = await send("GET", profile)
  assert.equal(saved.revision, 1)
  const [row] = saved.rows
  assert.equal(row.value, undefined)
  assert.equal(
    (await send("POST", profile + "/" + row.id + "/reveal")).value,
    "secret value"
  )

  const writer = new Database(
    join(live.root, identity.generation + ".sqlite"),
    { fileMustExist: true }
  )
  try {
    assert.notEqual(
      writer
        .prepare('SELECT "encryptedValue" FROM "ServiceEnvironmentVariable"')
        .pluck()
        .get(),
      "secret value"
    )
    writer.exec("BEGIN IMMEDIATE")
    await send("PATCH", service, { name: "Contended write" }, 500)
    writer.exec("ROLLBACK")
  } finally {
    writer.close()
  }
  assert.equal((await send("GET", service)).name, "Fixture service")
  await disconnectApplicationDatabase()
  const receipt = await makeSqliteBackup(options, backup.root)

  await connectApplicationDatabase()
  app = createDaemonApp(config)
  const reviewed = await send("GET", projectPath)
  assert.equal(reviewed.name, "Renamed project")
  assert.equal(reviewed.rootPath, project.rootPath)
  await send("DELETE", service)
  const confirmation = { keyword: "REMOVE", serviceCount: 0, rootPath: reviewed.rootPath }
  const stale = await send("DELETE", projectPath, {
    ...confirmation,
    rootPath: join(reviewed.rootPath, "stale"),
  }, 409)
  assert.equal(stale.code, "PROJECT_HAS_SERVICES")
  await send("DELETE", projectPath, confirmation)
  await disconnectApplicationDatabase()

  await restoreSqliteBackup(
    {
      ...options,
      root: recovered.root,
      verifyPostgresRollbackBlocked: () => true,
    },
    backup.root,
    receipt
  )
  process.env.DEVSTATION_SQLITE_ROOT = recovered.root
  await connectApplicationDatabase()
  app = createDaemonApp(config)
  assert.equal((await send("GET", profile)).revision, 1)
  assert.equal((await send("GET", service)).category, "FULL_STACK")
  assert.deepEqual((await send("GET", service)).preCommands, read.preCommands)
  await disconnectApplicationDatabase()
  process.env.DEVSTATION_SQLITE_GENERATION = randomUUID()
  await assert.rejects(connectApplicationDatabase)
})
