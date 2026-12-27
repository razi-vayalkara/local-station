import { createHash } from "node:crypto"
import type { Prisma } from "../../generated/sqlite/client.ts"
import { getApplicationDatabase } from "./application-database.ts"
import { profileConfig } from "../contracts/run-profiles.ts"
import type { WorkspacePreview } from "../contracts/workspace-import.ts"
import { ProjectPersistenceError } from "./projects.ts"

export async function projectState(
  id: string,
  db: Prisma.TransactionClient = getApplicationDatabase()
) {
  const project = await db.project.findUniqueOrThrow({
    where: { id },
    include: {
      services: {
        orderBy: { id: "asc" },
        include: { preCommands: { orderBy: { position: "asc" } } },
      },
      runProfiles: { orderBy: { id: "asc" } },
      workspaceImport: true,
    },
  })
  return {
    project,
    revision: createHash("sha256")
      .update(JSON.stringify(project))
      .digest("hex"),
  }
}

export async function relocate(
  tx: Prisma.TransactionClient,
  move: NonNullable<WorkspacePreview["move"]>
) {
  const { project, revision } = await projectState(move.projectId, tx)
  if (revision !== move.revision)
    throw new ProjectPersistenceError(
      "PROJECT_HAS_SERVICES",
      "Project changed. Review the move again."
    )
  const kept = new Set<string>()
  for (const row of move.services) {
    if (row.directory) {
      kept.add(row.id)
      await tx.service.update({
        where: { id: row.id },
        data: { workingDirectory: row.directory },
      })
    } else await tx.service.delete({ where: { id: row.id } })
  }
  for (const row of project.runProfiles) {
    const config = profileConfig.parse(row.configuration)
    if (config.steps.some((s) => !kept.has(s.serviceId)))
      await tx.runProfile.delete({ where: { id: row.id } })
    else
      await tx.runProfile.update({
        where: { id: row.id },
        data: {
          revision: { increment: 1 },
          configuration: { ...config, branches: [] },
        },
      })
  }
  await tx.workspaceImport.deleteMany({ where: { projectId: project.id } })
}

export async function deleteReviewedProject(
  projectId: string,
  revision: string
) {
  await getApplicationDatabase().$transaction(async (tx) => {
    if ((await projectState(projectId, tx)).revision !== revision)
      throw new ProjectPersistenceError(
        "PROJECT_HAS_SERVICES",
        "Review project changes."
      )
    await tx.project.delete({ where: { id: projectId } })
  })
}
