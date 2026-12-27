import path from "node:path"
import type { ProcessManager } from "../process/manager.ts"
import type { TerminalManager } from "../terminals/manager.ts"
import { findProjectByPath } from "../../../lib/persistence/projects.ts"
import { projectState } from "../../../lib/persistence/project-change.ts"
import { ProjectPersistenceError } from "../../../lib/persistence/projects.ts"
import { inspectServiceDirectory } from "./filesystem.ts"
import { profileConfig } from "../../../lib/contracts/run-profiles.ts"
import type { WorkspacePreview } from "../../../lib/contracts/workspace-import.ts"

export async function reviewMove(projectId: string, preview: WorkspacePreview) {
  const { project, revision } = await projectState(projectId)
  const services = []
  for (const service of project.services) {
    const relative = path.relative(project.rootPath, service.workingDirectory)
    const commands = [
      service.executable,
      service.arguments,
      service.portArguments,
      service.preCommands,
      ...project.runProfiles.flatMap((p) =>
        profileConfig
          .parse(p.configuration)
          .steps.filter((step) => step.serviceId === service.id)
          .map((step) => step.command)
      ),
    ]
    const command = JSON.stringify(commands).toLowerCase()
    let directory: string | null = null
    if (
      !path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !command.includes(
        JSON.stringify(project.rootPath).slice(1, -1).toLowerCase()
      ) &&
      !command.includes(project.rootPath.replaceAll("\\", "/").toLowerCase())
    ) {
      try {
        directory = (
          await inspectServiceDirectory(
            preview.rootPath,
            path.join(preview.rootPath, relative)
          )
        ).displayPath
      } catch {
        /* Missing or unsafe paths require an explicit reset. */
      }
    }
    services.push({ id: service.id, name: service.name, directory })
  }
  const kept = new Set(services.filter((s) => s.directory).map((s) => s.id))
  const profiles = project.runProfiles
    .filter((p) =>
      profileConfig
        .parse(p.configuration)
        .steps.some((s) => !kept.has(s.serviceId))
    )
    .map((p) => p.name)
  preview.move = { projectId, revision, services, profiles }
}

export async function checkDestination(
  preview: WorkspacePreview,
  projectId: string
) {
  const existing = await findProjectByPath(preview.rootPath)
  if (existing && existing.id !== projectId)
    throw new ProjectPersistenceError(
      "PROJECT_ALREADY_EXISTS",
      "Directory already registered."
    )
}

export async function changeProject<T>(
  id: string,
  manager: Pick<ProcessManager, "withBranchSwitch" | "stop" | "workload">,
  terminals: Pick<TerminalManager, "withProjectRemoval">,
  verify: () => Promise<string[]>,
  save: () => Promise<T>
) {
  return terminals.withProjectRemoval(id, () =>
    manager.withBranchSwitch(async (active) => {
      const ids = await verify()
      try {
        for (const service of ids)
          if (active.includes(service)) await manager.stop(id, service)
        if (manager.workload().entries.some((e) => ids.includes(e.id)))
          throw new Error()
      } catch {
        throw new ProjectPersistenceError(
          "PROJECT_HAS_SERVICES",
          "Could not verify service shutdown. Configuration retained."
        )
      }
      return save()
    })
  )
}
