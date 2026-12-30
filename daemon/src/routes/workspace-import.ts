import {
  changeProject,
  reviewMove,
  checkDestination,
} from "../services/project-change.ts"
import { gitExecutable, readRepository } from "../services/source-control.ts"
import type { ProcessManager } from "../process/manager.ts"
import { ProcessControlError } from "../process/errors.ts"
import { TerminalManagerError } from "../terminals/manager.ts"
import path from "node:path"
import { DISCOVERY_RESPONSE_BYTES } from "../../../lib/contracts/discovery.ts"
import type { TerminalManager } from "../terminals/manager.ts"
import { resolveExecutable } from "../process/executable.ts"
import {
  applyChanges,
  reviewChanges,
} from "../../../lib/persistence/workspace-rescan.ts"
import type { Hono } from "hono"
import {
  scanRequestSchema,
  saveRequestSchema,
  installRequestSchema,
  type WorkspaceApply,
  type InstallRequest,
  type WorkspacePreview,
  type WorkspaceImport,
} from "../../../lib/contracts/workspace-import.ts"
import {
  getProject,
  ProjectPersistenceError,
} from "../../../lib/persistence/projects.ts"
import {
  saveWorkspace,
  previousImport,
  ImportConflict,
} from "../../../lib/persistence/workspace-import.ts"
import { planWorkspace } from "../discovery/workspace-planner.ts"
import { digest } from "../discovery/manifest-reader.ts"
import {
  FilesystemError,
  inspectServiceDirectory,
  getDirectoryAvailability,
} from "../services/filesystem.ts"

const fail = (code: string) => ({
  ok: false as const,
  error: { code, message: "Workspace registration could not be completed." },
})
export function registerWorkspaceRoutes(
  app: Hono,
  terminals?: Pick<TerminalManager, "create"> &
    Partial<Pick<TerminalManager, "withProjectRemoval">>,
  manager?: ProcessManager
) {
  const scans = new Map<
    string,
    { preview: WorkspacePreview; depth: number; expires: number }
  >()
  function expire() {
    for (const [id, scan] of scans)
      if (scan.expires <= Date.now()) scans.delete(id)
  }
  function reviewed(input: WorkspaceApply | InstallRequest) {
    expire()
    const scan = scans.get(input.scanId)
    if (
      !scan ||
      scan.preview.revision !== input.revision ||
      scan.preview.rescan?.projectId !== input.projectId ||
      scan.preview.status !== "complete"
    )
      throw new ImportConflict()
    return scan.preview
  }
  async function revalidate(preview: WorkspacePreview, signal: AbortSignal) {
    const project = await getProject(preview.rescan!.projectId)
    if (project?.rootPath !== preview.rootPath) throw new ImportConflict()
    const fresh = await planWorkspace({ rootPath: project.rootPath }, signal)
    expire()
    if (
      fresh.revision !== preview.revision ||
      fresh.status !== "complete" ||
      !scans.has(preview.scanId)
    )
      throw new ImportConflict()
    signal.throwIfAborted()
  }
  async function apply(input: WorkspaceApply, signal: AbortSignal) {
    const preview = reviewed(input)
    await revalidate(preview, signal)
    for (const app of preview.applications)
      for (const s of app.suggestions)
        if (input.suggestions.includes(s.id))
          await inspectServiceDirectory(
            preview.rootPath,
            s.configuration.workingDirectory
          )
    signal.throwIfAborted()
    return applyChanges(input, preview)
  }
  async function install(input: InstallRequest, signal: AbortSignal) {
    const preview = reviewed(input)
    const app = preview.applications.find((a) => a.id === input.applicationId)
    const c = app?.commands.find((c) => c.id === input.commandId)
    if (
      !terminals ||
      !app ||
      !c?.invocation ||
      c.category !== "suggested" ||
      c.purpose !== "install" ||
      c.cwd !== app.directory ||
      !/^(npm|pnpm|yarn|bun|python|uv|poetry|pipenv|composer|bundle|dotnet|flutter|dart|go|cargo)$/.test(
        c.invocation.executable
      )
    )
      throw new ImportConflict()
    const { executable, args } = c.invocation
    return terminals.create(
      { projectId: input.projectId, name: "Install dependencies" },
      signal,
      async (environment, launchSignal) => {
        const search = { ...environment }
        for (const [key, value] of Object.entries(search))
          if (key.toUpperCase() === "PATH")
            search[key] = (value ?? "")
              .split(path.delimiter)
              .filter((entry) => /^[a-z]:[\\/]/i.test(entry))
              .join(path.delimiter)
        const launcher = await resolveExecutable(
          executable,
          search,
          launchSignal
        )
        await revalidate(preview, launchSignal)
        const directory = await inspectServiceDirectory(
          preview.rootPath,
          path.join(preview.rootPath, app.directory)
        )
        if (!scans.delete(preview.scanId)) throw new ImportConflict()
        return {
          directory: directory.displayPath,
          executable: launcher.spawnPath,
          args: [...launcher.argumentPrefix, ...args],
        }
      }
    )
  }
  async function register(input: WorkspaceImport, signal: AbortSignal) {
    const hash = digest(JSON.stringify(input))
    const previous = await previousImport(input.requestId, hash)
    if (previous) return previous
    expire()
    const scan = scans.get(input.scanId)
    if (
      !scan ||
      scan.preview.rootPath !== input.project.rootPath ||
      scan.preview.revision !== input.revision
    )
      throw new ImportConflict()
    const current = await planWorkspace(
      { rootPath: scan.preview.rootPath, depth: scan.depth },
      signal
    )
    if (
      current.revision !== input.revision ||
      current.rootPath !== scan.preview.rootPath
    )
      throw new ImportConflict()
    const services = [
      ...input.manualServices,
      ...input.applications.flatMap((a) =>
        a.services.map((s) => s.configuration)
      ),
    ]
    for (const service of services) {
      signal.throwIfAborted()
      const directory = await inspectServiceDirectory(
        current.rootPath,
        service.workingDirectory
      )
      service.workingDirectory = directory.displayPath
    }
    signal.throwIfAborted()
    if (scan.expires <= Date.now()) throw new ImportConflict()
    for (const choice of input.branches ?? []) {
      if (scan.preview.status !== "complete") throw new ImportConflict()
      const repo = scan.preview.repositories.find(
        (r) => r.id === choice.repository
      )
      const git = await gitExecutable(signal)
      if (
        !repo ||
        !git ||
        !(await readRepository(git, repo.rootPath, signal)).local.some(
          (b) => b.name === choice.target
        )
      )
        throw new ImportConflict()
    }
    const move = scan.preview.move
    if (move) {
      if (
        !manager ||
        !terminals?.withProjectRemoval ||
        input.move?.projectId !== move.projectId ||
        input.move.revision !== move.revision ||
        !input.move.confirmed
      )
        throw new ImportConflict()
      return changeProject(
        move.projectId,
        manager,
        { withProjectRemoval: terminals.withProjectRemoval.bind(terminals) },
        async () => {
          await checkDestination(current, move.projectId)
          await reviewMove(move.projectId, current)
          if (JSON.stringify(current.move) !== JSON.stringify(move))
            throw new ImportConflict()
          signal.throwIfAborted()
          return move.services.map((s) => s.id)
        },
        async () => {
          signal.throwIfAborted()
          for (const row of move.services)
            if (row.directory)
              await inspectServiceDirectory(current.rootPath, row.directory)
          const saved = await saveWorkspace(input, scan.preview, hash)
          for (const row of move.services)
            if (!row.directory) manager.forgetServiceLogs(row.id)
          return saved
        }
      )
    }
    return saveWorkspace(input, scan.preview, hash)
  }
  for (const route of [
    "/workspace-scans",
    "/workspace-imports",
    "/workspace-installs",
  ]) {
    app.post(route, async (context) => {
      const req = context.req
      if (
        new URL(req.url).search ||
        req.header("content-type")?.split(";", 1)[0] !== "application/json"
      )
        return context.json(fail("INVALID_REQUEST"), 400)
      const body = await req.json().catch(() => null)
      const signal = AbortSignal.any([
        req.raw.signal,
        AbortSignal.timeout(35000),
      ])
      try {
        if (route === "/workspace-scans") {
          const parsed = scanRequestSchema.safeParse(body)
          if (!parsed.success) return context.json(fail("INVALID_REQUEST"), 400)
          const input = parsed.data
          const request =
            "projectId" in input
              ? {
                  rootPath: (await getProject(input.projectId))?.rootPath,
                  depth: 6,
                }
              : input
          if (!request.rootPath) throw new ImportConflict()
          const preview = await planWorkspace(request, signal)
          if ("projectId" in input) {
            await reviewChanges(input.projectId, preview)
            if (
              Buffer.byteLength(JSON.stringify(preview)) >
              DISCOVERY_RESPONSE_BYTES - 128
            ) {
              preview.status = "partial"
              preview.rescan = {
                projectId: input.projectId,
                revision: preview.rescan!.revision,
                changes: ["Too many changes to review safely."],
                eligible: [],
              }
              preview.warnings = [
                { code: "RESPONSE_LIMIT", source: null },
                ...preview.warnings.slice(0, 31),
              ]
            }
          }
          if ("moveFrom" in input && input.moveFrom)
            await reviewMove(input.moveFrom, preview)
          if (!("projectId" in input) && preview.repositories.length) {
            const budget = AbortSignal.any([signal, AbortSignal.timeout(6000)])
            const git = await gitExecutable(budget)
            if (git) {
              const queue = [...preview.repositories]
              async function inspect(exe: string) {
                while (queue.length && !budget.aborted) {
                  const repo = queue.shift()!
                  try {
                    const data = await readRepository(
                      exe,
                      repo.rootPath,
                      budget
                    )
                    repo.branch = data.branch
                    repo.kind = data.kind
                    repo.local = data.local.map((b) => b.name)
                    if (
                      Buffer.byteLength(JSON.stringify(preview)) >
                      DISCOVERY_RESPONSE_BYTES - 128
                    )
                      delete repo.local
                  } catch {
                    signal.throwIfAborted()
                  }
                }
              }
              await Promise.all([inspect(git), inspect(git)])
            }
          }
          if (
            Buffer.byteLength(JSON.stringify(preview)) >
            DISCOVERY_RESPONSE_BYTES - 128
          )
            throw new ImportConflict()
          expire()
          if (scans.size >= 16) scans.delete(scans.keys().next().value!)
          scans.set(preview.scanId, {
            preview,
            depth: request.depth,
            expires: Date.now() + 600000,
          })
          return context.json({ ok: true, data: preview })
        }
        if (route === "/workspace-installs") {
          const parsed = installRequestSchema.safeParse(body)
          if (!parsed.success) return context.json(fail("INVALID_REQUEST"), 400)
          return context.json(
            { ok: true, data: await install(parsed.data, signal) },
            201
          )
        }
        const parsed = saveRequestSchema.safeParse(body)
        if (!parsed.success) return context.json(fail("INVALID_REQUEST"), 400)
        const id =
          "projectId" in parsed.data
            ? await apply(parsed.data, signal)
            : await register(parsed.data, signal)
        const project = await getProject(id)
        if (!project) throw new ImportConflict()
        const { _count, icon, iconColor, ...fields } = project
        return context.json(
          {
            ok: true,
            data: {
              ...fields,
              appearance: icon && iconColor ? { icon, color: iconColor } : undefined,
              serviceCount: _count.services,
              directoryAvailability: await getDirectoryAvailability(
                project.rootPath
              ),
            },
          },
          201
        )
      } catch (error) {
        if (error instanceof TerminalManagerError)
          return context.json(fail(error.code), 409)
        if (error instanceof ProcessControlError)
          return context.json(fail("PROJECT_HAS_SERVICES"), 409)
        if (error instanceof ImportConflict)
          return context.json(fail("STALE_WORKSPACE"), 409)
        if (error instanceof ProjectPersistenceError)
          return context.json(fail(error.code), 409)
        if (error instanceof FilesystemError)
          return context.json(fail(error.code), 400)
        return context.json(fail("WORKSPACE_UNAVAILABLE"), 503)
      }
    })
  }
}
