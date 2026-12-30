import assert from "node:assert/strict"
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs"
import { isAbsolute, join, normalize } from "node:path"
import Database from "better-sqlite3"
import { configureCutoverSqlite, migrateServiceTable, sqliteSchemaVersion } from "./sqlite-cutover.mjs"

const migration = "prisma/sqlite/migrations/20261211120000_foundation/migration.sql"

export function initializeDevelopmentSqlite(file, nativeBinding) {
  assert.ok(isAbsolute(file) && normalize(file) === file)
  if (existsSync(file)) {
    assert.ok(lstatSync(file).isFile() && realpathSync(file) === file)
  }
  const database = new Database(file, { nativeBinding, timeout: 100 })
  try {
    configureCutoverSqlite(database)
    migrateServiceTable(database, () => {
      const version = database.pragma("user_version", { simple: true })
      if (version === sqliteSchemaVersion) return
      if (version === 0) {
        assert.equal(database.prepare("SELECT count(*) FROM sqlite_schema").pluck().get(), 0)
        database.exec(readFileSync(join(process.cwd(), migration), "utf8"))
      } else {
        assert.ok([1, 2, 3, 4].includes(version))
        assert.equal(database.prepare("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('Project','Service','ServiceEnvironmentVariable','ServicePreCommand')").pluck().get(), 4)
        assert.equal(database.prepare("SELECT count(*) FROM sqlite_schema WHERE name='CutoverState'").pluck().get(), 0)
      }
      if (version < 2) database.exec(readFileSync(join(process.cwd(), "prisma/sqlite/migrations/20261222120000_workspace_import/migration.sql"), "utf8"))
      if (version >= 2) assert.equal(database.prepare("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='WorkspaceImport'").pluck().get(), 1)
      if (version < 3) database.exec(readFileSync(join(process.cwd(), "prisma/sqlite/migrations/20261222170000_run_profiles/migration.sql"), "utf8"))
      else assert.equal(database.prepare("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='RunProfile'").pluck().get(), 1)
      if (version < 4) database.exec(readFileSync(join(process.cwd(), "prisma/sqlite/migrations/20261227120000_full_stack/migration.sql"), "utf8"))
      database.exec(readFileSync(join(process.cwd(), "prisma/sqlite/migrations/20261230120000_project_appearance/migration.sql"), "utf8"))
      database.pragma("user_version = " + sqliteSchemaVersion)
    })
  } finally {
    database.close()
  }
  return file
}
