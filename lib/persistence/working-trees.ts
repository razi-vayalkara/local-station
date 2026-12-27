import { randomUUID } from "node:crypto"
import { getApplicationDatabase } from "./application-database.ts"
import { baselineSchema } from "./workspace-rescan.ts"
import { ImportConflict } from "./workspace-import.ts"

export function preferences(value: unknown) {
  return value == null ? [] : baselineSchema.parse(value).preferences
}
export async function preferBranch(
  projectId: string,
  rootPath: string,
  root: string,
  target: string | null
) {
  await getApplicationDatabase().$transaction(async (tx) => {
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      include: { workspaceImport: true },
    })
    if (project.rootPath !== rootPath) throw new ImportConflict()
    const baseline = baselineSchema.parse(
      project.workspaceImport?.baseline ?? {
        applications: [],
        repositories: [],
      }
    )
    baseline.preferences = baseline.preferences.filter(
      (p) => p.root.toLowerCase() !== root.toLowerCase()
    )
    if (target) baseline.preferences.push({ root, target })
    await tx.workspaceImport.upsert({
      where: { projectId },
      create: {
        projectId,
        requestId: randomUUID(),
        requestDigest: "0".repeat(64),
        revision: "0".repeat(64),
        baseline,
      },
      update: { baseline },
    })
  })
}
