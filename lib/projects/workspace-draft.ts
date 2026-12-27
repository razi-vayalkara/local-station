import { serviceCreateSchema } from "../contracts/services.ts"
import { environmentProfileSaveSchema } from "../contracts/service-environments.ts"
import type {
  WorkspaceImport,
  WorkspacePreview,
} from "../contracts/workspace-import.ts"

export type App = WorkspacePreview["applications"][number]
export type Config = WorkspaceImport["manualServices"][number]
export type Row = {
  id: string
  app?: App
  suggestion?: string
  config: Config
  selected: boolean
  profile: boolean
  environment: "DEVELOPMENT" | "TESTING"
  variables: {
    key: string
    value: string
    locked: boolean
    sensitive: boolean
  }[]
}
export type Draft = {
  preview: WorkspacePreview
  rows: Row[]
  branches: Record<string, string>
  active?: string
  confirmed: boolean
  requestId: string
}
export const normalize = (p: string) =>
  p.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase()
export function repository(preview: WorkspacePreview, directory: string) {
  const folder = normalize(directory) + "\\"
  return preview.repositories
    .filter((r) => folder.startsWith(normalize(r.rootPath) + "\\"))
    .sort((a, b) => b.rootPath.length - a.rootPath.length)[0]
}
export function newRow(
  root: string,
  app?: App,
  suggestion?: App["suggestions"][number]
): Row {
  const directory =
    app && app.directory !== "."
      ? root.replace(/[\\/]$/, "") + "\\" + app.directory.replaceAll("/", "\\")
      : root
  const config = suggestion?.configuration ?? {
    ...serviceCreateSchema.parse({
      name: app?.name ?? "New service",
      category: "CUSTOM",
      executable: "npm",
      workingDirectory: directory,
    }),
    executable: "",
  }
  return {
    id: suggestion?.id ?? app?.id ?? crypto.randomUUID(),
    app,
    suggestion: suggestion?.id,
    config,
    selected: !!suggestion,
    environment: "DEVELOPMENT",
    profile: false,
    variables: [],
  }
}
export function initial(preview: WorkspacePreview): Draft {
  const rows: Row[] = []
  for (const app of preview.applications) {
    if (!["application", "uncertain", "infrastructure"].includes(app.kind))
      continue
    const nested =
      /^(?:.*\/)?src-tauri$/i.test(app.directory) &&
      preview.applications.some(
        (parent) =>
          parent.suggestions.length &&
          (parent.directory === "." ? "" : parent.directory + "/") +
            "src-tauri" ===
            app.directory
      )
    const items = app.suggestions.length
      ? app.suggestions.map((s) => newRow(preview.rootPath, app, s))
      : [newRow(preview.rootPath, app)]
    for (const item of items) {
      if (nested || preview.move) item.selected = false
      rows.push(item)
    }
  }
  return {
    preview,
    rows,
    active: (rows.find((r) => r.selected) ?? rows[0])?.id,
    branches: {},
    confirmed: false,
    requestId: crypto.randomUUID(),
  }
}
export function errors(draft: Draft, row: Row) {
  const issues: Record<string, string> = {}
  const parsed = serviceCreateSchema.safeParse(row.config)
  if (!parsed.success)
    for (const issue of parsed.error.issues)
      issues[String(issue.path[0])] = issue.message
  if (
    !normalize(row.config.workingDirectory)
      .concat("\\")
      .startsWith(normalize(draft.preview.rootPath) + "\\") ||
    row.config.workingDirectory.split(/[\\/]/).includes("..")
  )
    issues.workingDirectory = "Choose a directory inside this project."
  const name = row.config.name.trim().toLowerCase()
  if (
    draft.rows.some(
      (r) =>
        r.selected && r !== row && r.config.name.trim().toLowerCase() === name
    ) ||
    draft.preview.move?.services.some(
      (s) => s.directory && s.name.toLowerCase() === name
    )
  )
    issues.name = "Choose a unique service name."
  const env = environmentProfileSaveSchema.safeParse({
    revision: 0,
    rows: row.variables,
  })
  if (!env.success) issues.variables = env.error.issues[0].message
  return issues
}
export function selection(draft: Draft) {
  const { preview, rows, branches, requestId } = draft
  const chosen = rows.filter((r) => r.selected)
  const applications = preview.applications.flatMap((app) => {
    const services = chosen
      .filter((r) => r.app === app && r.suggestion)
      .map((r) => ({ suggestionId: r.suggestion!, configuration: r.config }))
    return services.length ? [{ applicationId: app.id, services }] : []
  })
  return {
    scanId: preview.scanId,
    revision: preview.revision,
    requestId,
    applications,
    move:
      preview.move && draft.confirmed
        ? {
            projectId: preview.move.projectId,
            revision: preview.move.revision,
            confirmed: true as const,
          }
        : undefined,
    manualServices: chosen.filter((r) => !r.suggestion).map((r) => r.config),
    branches: Object.entries(branches)
      .filter(
        ([id, target]) =>
          target &&
          chosen.some(
            (r) => repository(preview, r.config.workingDirectory)?.id === id
          )
      )
      .map(([repository, target]) => ({ repository, target })),
    settings: chosen
      .filter((r) => r.profile || r.variables.length)
      .map((r) => ({
        name: r.config.name.trim(),
        environment: r.environment,
        profile: r.profile,
        variables: { revision: 0, rows: r.variables },
      })),
  }
}
