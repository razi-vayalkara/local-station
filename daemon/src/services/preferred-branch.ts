import path from "node:path"
import { lstat } from "node:fs/promises"
import { preferences } from "../../../lib/persistence/working-trees.ts"
import { getApplicationDatabase } from "../../../lib/persistence/application-database.ts"
import {
  gitExecutable,
  readRepository,
  owner,
  switchBranch,
  checkRunning,
  GitFailure,
} from "./source-control.ts"
import { sourceErrors } from "../../../lib/contracts/source-control.ts"
import { ProcessControlError } from "../process/errors.ts"

// Called inside startup admission. Explicit profile targets have already been reviewed.
export async function ensureBranch(
  projectId: string,
  directory: string,
  active: () => string[] | null,
  overrides: string[] = [],
  admission?: AbortSignal
) {
  const db = getApplicationDatabase()
  const record = await db.workspaceImport.findUnique({
    where: { projectId },
    select: { baseline: true },
  })
  const preferred = owner(preferences(record?.baseline), directory)
  if (!preferred) return
  try {
    const signal = AbortSignal.any([
      AbortSignal.timeout(15000),
      ...(admission ? [admission] : []),
    ])
    const { root, target } = preferred
    for (
      let cursor = directory;
      path.relative(root, cursor);
      cursor = path.dirname(cursor)
    ) {
      if (path.dirname(cursor) === cursor) throw new GitFailure("GIT_STALE")
      try {
        await lstat(path.join(cursor, ".git"))
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
    }
    const git = await gitExecutable(signal)
    if (!git) throw new GitFailure("GIT_UNAVAILABLE")
    const repo = await readRepository(git, root, signal)
    if (overrides.includes(repo.id)) return
    if (repo.busy) throw new GitFailure("GIT_BUSY")
    if (!repo.local.some((b) => b.name === target))
      throw new GitFailure("GIT_STALE")
    if (repo.branch === target) return
    const ids = active()
    if (!ids) throw new GitFailure("GIT_ACTIVE")
    const running = await db.service.findMany({
      where: { id: { in: ids } },
      select: { workingDirectory: true },
    })
    if (running.length !== ids.length) throw new GitFailure("GIT_ACTIVE")
    await checkRunning(
      root,
      running.map((r) => r.workingDirectory)
    )
    await switchBranch(
      git,
      root,
      {
        action: "switch",
        projectId,
        repository: repo.id,
        revision: repo.revision,
        target,
        confirmed: true,
      },
      signal
    )
  } catch (error) {
    throw new ProcessControlError(
      "BRANCH_UNAVAILABLE",
      error instanceof GitFailure
        ? sourceErrors[error.code]
        : sourceErrors.GIT_FAILED
    )
  }
}
