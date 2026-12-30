import type { Prisma, PrismaClient, Project } from "../../generated/sqlite/client.ts"
import type { ProjectAppearance, ProjectUpdateInput } from "../contracts/projects.ts"
import { getApplicationDatabase } from "./application-database.ts"
import { normalizeWindowsProjectPath } from "./paths.ts"

export interface CreateProjectInput {
  name: string
  appearance?: ProjectAppearance
  description?: string | null
  rootPath: string
}

export class ProjectPersistenceError extends Error {
  constructor(
    readonly code: "PROJECT_NOT_FOUND" | "PROJECT_ALREADY_EXISTS" | "PROJECT_HAS_SERVICES",
    message: string
  ) {
    super(message)
    this.name = "ProjectPersistenceError"
  }
}

function isPrismaCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code
}

const projectSelection = {
  id: true,
  name: true,
  description: true,
  icon: true,
  iconColor: true,
  rootPath: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { services: true } },
} satisfies Prisma.ProjectSelect

export type ProjectRecord = Prisma.ProjectGetPayload<{ select: typeof projectSelection }>

export async function listProjects(
  database: PrismaClient = getApplicationDatabase()
): Promise<ProjectRecord[]> {
  return database.project.findMany({
    select: projectSelection,
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  })
}

export async function getProject(
  projectId: string,
  database: PrismaClient = getApplicationDatabase()
): Promise<ProjectRecord | null> {
  return database.project.findUnique({ where: { id: projectId }, select: projectSelection })
}

export async function createProject(
  input: CreateProjectInput,
  database: PrismaClient = getApplicationDatabase()
): Promise<Project> {
  const paths = normalizeWindowsProjectPath(input.rootPath)

  try {
    return await database.project.create({
      data: { name: input.name, description: input.description, icon: input.appearance?.icon, iconColor: input.appearance?.color, ...paths },
    })
  } catch (error) {
    if (isPrismaCode(error, "P2002")) {
      throw new ProjectPersistenceError("PROJECT_ALREADY_EXISTS", "That directory is already registered.")
    }
    throw error
  }
}

export async function updateProject(
  projectId: string,
  input: ProjectUpdateInput,
  database: PrismaClient = getApplicationDatabase()
): Promise<ProjectRecord> {
  if (input.importAppearance) {
    // Never let a stale browser preference replace an explicit choice, including a reset.
    await database.project.updateMany({
      where: { id: projectId, icon: null, iconColor: null },
      data: { icon: input.importAppearance.icon, iconColor: input.importAppearance.color },
    })
  }
  const existing = await getProject(projectId, database)
  if (!existing) throw new ProjectPersistenceError("PROJECT_NOT_FOUND", "Project not found.")
  if (input.rootPath && input.rootPath !== existing.rootPath && existing._count.services > 0) {
    throw new ProjectPersistenceError(
      "PROJECT_HAS_SERVICES",
      "Review the new directory and confirm the service changes."
    )
  }
  if (input.importAppearance) return existing
  const data: Prisma.ProjectUpdateInput = {}
  if (input.appearance) {
    data.icon = input.appearance.icon
    data.iconColor = input.appearance.color
  }
  if (input.name !== undefined) data.name = input.name
  if (input.description !== undefined) data.description = input.description
  if (input.rootPath !== undefined) Object.assign(data, normalizeWindowsProjectPath(input.rootPath))
  try {
    return await database.project.update({
      where: {
        id: projectId,
        ...(input.rootPath && input.rootPath !== existing.rootPath
          ? { services: { none: {} }, workspaceImport: null, runProfiles: { none: {} } }
          : {}),
      },
      data,
      select: projectSelection,
    })
  } catch (error) {
    if (isPrismaCode(error, "P2002")) {
      throw new ProjectPersistenceError("PROJECT_ALREADY_EXISTS", "That directory is already registered.")
    }
    if (isPrismaCode(error, "P2025")) {
      throw new ProjectPersistenceError("PROJECT_NOT_FOUND", "Project not found.")
    }
    throw error
  }
}

export async function removeProject(
  projectId: string,
  database: PrismaClient = getApplicationDatabase()
): Promise<void> {
  await database.$transaction(async (transaction) => {
    const existing = await transaction.project.findUnique({
      where: { id: projectId },
      select: { id: true, _count: { select: { services: true } } },
    })
    if (!existing) throw new ProjectPersistenceError("PROJECT_NOT_FOUND", "Project not found.")
    if (existing._count.services > 0) {
      throw new ProjectPersistenceError(
        "PROJECT_HAS_SERVICES",
        "Review service shutdown and confirm removal."
      )
    }
    await transaction.project.delete({ where: { id: projectId } })
  })
}

export async function findProjectByPath(
  rootPath: string,
  database: PrismaClient = getApplicationDatabase()
): Promise<Project | null> {
  const { normalizedRootPath } = normalizeWindowsProjectPath(rootPath)

  return database.project.findUnique({ where: { normalizedRootPath } })
}

export async function findProjectWithServices(
  projectId: string,
  database: PrismaClient = getApplicationDatabase()
): Promise<Prisma.ProjectGetPayload<{ include: { services: true } }> | null> {
  return database.project.findUnique({
    where: { id: projectId },
    include: { services: true },
  })
}
