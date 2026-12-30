import assert from "node:assert/strict"
import { test } from "node:test"
import { projectUpdateSchema } from "../../lib/contracts/projects.ts"

test("icon updates reject invalid choices and mixed legacy imports", () => {
  const appearance = { icon: "rocket", color: "red" }
  assert.equal(projectUpdateSchema.safeParse({ appearance }).success, true)
  assert.equal(
    projectUpdateSchema.safeParse({
      appearance: { ...appearance, color: "invalid" },
    }).success,
    false
  )
  assert.equal(
    projectUpdateSchema.safeParse({
      importAppearance: appearance,
      name: "Other",
    }).success,
    false
  )
})
