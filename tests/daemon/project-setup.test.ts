import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  projectSetupSchema,
  projectCreateSchema,
} from "../../lib/contracts/projects.ts"
import { setupProject } from "../../daemon/src/services/project-setup.ts"

const repo = { mode: "fresh", remote: "", folder: "" }
const input = {
  name: "Example",
  layout: "single",
  basePath: "C:\\DEV",
  repositories: [repo],
}

test("project plans reject unsafe or overlapping paths and invalid remotes", () => {
  for (const name of [
    "..",
    "a/b",
    "C:drive",
    "NUL",
    "aux.txt",
    "Test.",
    "foo:bar",
    ".git",
    "a\\b",
  ]) {
    assert.equal(
      projectCreateSchema.safeParse({ ...input, name }).success,
      false,
      name
    )
  }
  for (const folders of [
    ["../secret"],
    ["a\\..\\b"],
    [".git/config"],
    ["/root"],
    ["web", "WEB"],
    ["apps/web", "Apps"],
    ["apps/weB", "apps\\web"],
  ]) {
    assert.equal(
      projectCreateSchema.safeParse({
        ...input,
        layout: "nested",
        repositories: folders.map((folder) => ({ ...repo, folder })),
      }).success,
      false
    )
  }
  for (const remote of [
    "",
    "file:///C:/work",
    "--help",
    "https://user:secret@example.org/r",
    "https://example.org/r?token=123",
    "ext::test",
  ]) {
    assert.equal(
      projectCreateSchema.safeParse({
        ...input,
        repositories: [{ ...repo, mode: "clone", remote }],
      }).success,
      false
    )
  }
  assert.equal(
    projectCreateSchema.safeParse({ ...input, rootPath: "C:\\old" }).success,
    false
  )
})

test(
  "creates fresh repos with origins, mixes nested clones, and cleans failed staging",
  { skip: process.platform !== "win32" },
  async (t) => {
    const basePath = await mkdtemp(join(tmpdir(), "station-setup-"))
    t.after(() => rm(basePath, { recursive: true, force: true, maxRetries: 3 }))
    const remote = "https://example.org/atlas.git"
    const plan = projectSetupSchema.parse({
      ...input,
      basePath,
      repositories: [{ ...repo, remote }],
    })
    const vacant = async () => null
    const root = await setupProject(plan, vacant)
    assert.equal(
      execFileSync("git.exe", ["remote", "get-url", "origin"], {
        cwd: root,
        encoding: "utf8",
      }).trim(),
      remote
    )
    await assert.rejects(setupProject(plan, vacant), {
      code: "PROJECT_FOLDER_EXISTS",
    })
    await readFile(join(root, ".git", "HEAD"))
    const nested = projectSetupSchema.parse({
      ...plan,
      layout: "nested",
      name: "Nested",
      repositories: [
        { ...repo, folder: "apps/web" },
        {
          folder: "api",
          mode: "clone",
          remote: "git@example.org:team/api.git",
        },
      ],
    })
    await assert.rejects(
      setupProject(nested, vacant, async (_, args) => {
        if (args[0] === "clone") throw new Error("offline")
      })
    )
    assert.deepEqual(await readdir(basePath), ["Example"])
    const dest = await setupProject(nested, vacant, async (cwd, args) => {
      // Substitute the disposable local repo so this check never requires network access.
      if (args[0] === "clone") {
        assert.deepEqual(args, [
          "clone",
          "--quiet",
          "--",
          "git@example.org:team/api.git",
          ".",
        ])
        args[3] = root
        args.splice(1, 0, "--no-local")
      }
      execFileSync("git.exe", args, {
        cwd,
        stdio: ["ignore", "ignore", "inherit"],
      })
    })
    for (const folder of ["apps/web", "api"])
      await readFile(join(dest, folder, ".git", "HEAD"))
  }
)
