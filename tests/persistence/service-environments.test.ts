import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import test from "node:test"
import { environmentProfileSaveSchema } from "../../lib/contracts/service-environments.ts"
import { parseEnvironmentImport } from "../../lib/services/parse-environment-import.ts"
import {
  decryptEnvironmentValue,
  encryptEnvironmentValue,
  EnvironmentKeyError,
} from "../../lib/persistence/environment-crypto.ts"

test("project database URLs can be imported and saved together", () => {
  const { entries, skipped } = parseEnvironmentImport(
    "DATABASE_URL=project\nTEST_DATABASE_URL=project-test\nDIRECT_URL=project-direct\nDEVSTATION_DATABASE_URL=blocked"
  )
  assert.deepEqual(skipped, ["DEVSTATION_DATABASE_URL"])
  const { rows } = environmentProfileSaveSchema.parse({
    revision: 0,
    rows: entries.map((entry) => ({ ...entry, sensitive: true, locked: false })),
  })
  assert.deepEqual(rows.map(({ key, value }) => [key, value]), [
    ["DATABASE_URL", "project"],
    ["TEST_DATABASE_URL", "project-test"],
    ["DIRECT_URL", "project-direct"],
  ])
})

test("environment validation keeps empty and Unicode values while rejecting duplicate and protected keys", () => {
  assert.equal(
    environmentProfileSaveSchema.safeParse({
      revision: 0,
      rows: [
        { key: "EMPTY", value: "", locked: false, sensitive: false },
        { key: "UNICODE", value: "雪 = yes", locked: false, sensitive: true },
      ],
    }).success,
    true
  )
  assert.equal(
    environmentProfileSaveSchema.safeParse({
      revision: 0,
      rows: [{ key: "Path", value: "x", locked: false, sensitive: false }],
    }).success,
    false
  )
  assert.equal(
    environmentProfileSaveSchema.safeParse({
      revision: 0,
      rows: [
        { key: "foo", value: "x", locked: false, sensitive: false },
        { key: "FOO", value: "y", locked: false, sensitive: false },
      ],
    }).success,
    false
  )
  assert.equal(
    environmentProfileSaveSchema.safeParse({
      revision: 0,
      rows: [{ key: "bad-key", value: "x", locked: false, sensitive: false }],
    }).success,
    false
  )
})

test("environment encryption authenticates record context and fails without its dedicated key", () => {
  const previous = process.env.DEVSTATION_ENV_ENCRYPTION_KEY
  const service = randomUUID(),
    row = randomUUID()
  try {
    process.env.DEVSTATION_ENV_ENCRYPTION_KEY =
      randomBytes(32).toString("base64")
    const encrypted = encryptEnvironmentValue(
      service,
      "DEVELOPMENT",
      row,
      "API_KEY",
      "secret value"
    )
    assert.equal(encrypted.includes("secret value"), false)
    assert.equal(
      decryptEnvironmentValue(
        service,
        "DEVELOPMENT",
        row,
        "API_KEY",
        encrypted
      ),
      "secret value"
    )
    assert.throws(
      () =>
        decryptEnvironmentValue(service, "TESTING", row, "API_KEY", encrypted),
      EnvironmentKeyError
    )
    assert.throws(
      () =>
        decryptEnvironmentValue(
          service,
          "DEVELOPMENT",
          randomUUID(),
          "API_KEY",
          encrypted
        ),
      EnvironmentKeyError
    )
    delete process.env.DEVSTATION_ENV_ENCRYPTION_KEY
    assert.throws(
      () =>
        decryptEnvironmentValue(
          service,
          "DEVELOPMENT",
          row,
          "API_KEY",
          encrypted
        ),
      EnvironmentKeyError
    )
  } finally {
    if (previous === undefined) delete process.env.DEVSTATION_ENV_ENCRYPTION_KEY
    else process.env.DEVSTATION_ENV_ENCRYPTION_KEY = previous
  }
})
