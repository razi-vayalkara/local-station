import { relocate } from "./project-change.ts"
import { encryptEnvironmentValue } from "./environment-crypto.ts"
import { profileConfig } from "../contracts/run-profiles.ts"
import { randomUUID } from "node:crypto"
import type {
  WorkspaceImport,
  WorkspacePreview,
} from "../contracts/workspace-import.ts"
import { getApplicationDatabase } from "./application-database.ts"
import { normalizeWindowsProjectPath } from "./paths.ts"
import { ProjectPersistenceError } from "./projects.ts"

export function snapshot(app: WorkspacePreview["applications"][number]) {
  return {
    id: app.id,
    directory: app.directory,
    repositoryId: app.repositoryId,
    kind: app.kind,
    technologies: app.technologies.map((t) => t.id),
    configuration: app.configurationRevision,
    commands: app.commands.map(({ id, fingerprint, name }) => ({
      id,
      fingerprint,
      name,
    })),
  }
}

export class ImportConflict extends Error {}

export async function previousImport(requestId: string, requestDigest: string) {
  const row = await getApplicationDatabase().workspaceImport.findUnique({
    where: { requestId },
    select: { projectId: true, requestDigest: true },
  })
  if (row && row.requestDigest !== requestDigest) throw new ImportConflict()
  return row?.projectId
}

export async function saveWorkspace(
  input: WorkspaceImport,
  preview: WorkspacePreview,
  requestDigest: string
) {
  const serviceRows = input.manualServices.map((configuration) => ({
    id: randomUUID(),
    configuration,
  }))
  const applications = input.applications.map((selection) => {
    const app = preview.applications.find(
      (a) => a.id === selection.applicationId
    )
    if (!app) throw new ImportConflict()
    const services = selection.services.map(
      ({ suggestionId, configuration }) => {
        const suggestion = app.suggestions.find((s) => s.id === suggestionId)
        if (!suggestion) throw new ImportConflict()
        const id = randomUUID()
        serviceRows.push({ id, configuration })
        return {
          id,
          commandId: suggestion.commandId,
          detected: suggestion.configuration,
        }
      }
    )
    return {
      ...snapshot(app),
      services,
    }
  })
  const repositories = preview.repositories
    .filter((r) => applications.some((a) => a.repositoryId === r.id))
    .map(({ id, rootPath }) => ({ id, rootPath }))
  try {
    const preferences = (input.branches ?? []).map(({ repository, target }) => {
      const repo = preview.repositories.find((r) => r.id === repository)
      if (!repo?.local?.includes(target)) throw new ImportConflict()
      return { root: repo.rootPath, target }
    })
    const settings = (name: string) =>
      input.settings?.find((s) => s.name === name)
    const steps = serviceRows
      .filter((s) => settings(s.configuration.name)?.profile)
      .map(({ id, configuration }) => ({
        serviceId: id,
        dependsOn: [],
        environment: settings(configuration.name)!.environment,
        command: null,
        port: null,
        healthCheck: false,
      }))
    const { appearance, ...registration } = input.project
    const data = {
      ...registration,
      icon: appearance?.icon,
      iconColor: appearance?.color,
      runProfiles: steps.length
        ? {
            create: {
              name: "Workspace",
              nameKey: "workspace",
              configuration: profileConfig.parse({ steps, branches: [] }),
            },
          }
        : undefined,
      ...normalizeWindowsProjectPath(preview.rootPath),
      workspaceImport: {
        create: {
          requestId: input.requestId,
          requestDigest,
          revision: preview.revision,
          baseline: { applications, repositories, preferences },
        },
      },
      services: {
        create: serviceRows.map(
          ({ id, configuration: { preCommands, ...config } }) => ({
            id,
            ...config,
            environmentVariables: {
              create:
                settings(config.name)?.variables.rows.map((row, position) => {
                  const variableId = randomUUID()
                  const environment = settings(config.name)!.environment
                  return {
                    id: variableId,
                    key: row.key,
                    normalizedKey: row.key.toUpperCase(),
                    environment,
                    position,
                    sensitive: true,
                    locked: false,
                    encryptedValue: encryptEnvironmentValue(
                      id,
                      environment,
                      variableId,
                      row.key,
                      row.value ?? ""
                    ),
                  }
                }) ?? [],
            },
            preCommands: {
              create: preCommands.map((command, position) => ({
                ...command,
                position,
              })),
            },
          })
        ),
      },
    }
    const db = getApplicationDatabase()
    const move = preview.move
    if (
      move &&
      (!input.move?.confirmed ||
        input.move.revision !== move.revision ||
        input.move.projectId !== move.projectId ||
        steps.length)
    )
      throw new ImportConflict()
    if (input.move && !move) throw new ImportConflict()
    const project = move
      ? await db.$transaction(async (tx) => {
          await relocate(tx, move)
          return tx.project.update({
            where: { id: move.projectId },
            data,
            select: { id: true },
          })
        })
      : await db.project.create({ data, select: { id: true } })
    return project.id
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002"
    ) {
      const previous = await previousImport(input.requestId, requestDigest)
      if (previous) return previous
      throw new ProjectPersistenceError(
        "PROJECT_ALREADY_EXISTS",
        "That directory is already registered."
      )
    }
    throw error
  }
}
