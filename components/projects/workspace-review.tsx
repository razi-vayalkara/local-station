"use client"
import { useState, useEffect } from "react"
import { Plus, RefreshCw, Trash2, FolderTree } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Choice } from "@/components/ui/choice"
import { ArgumentEditor } from "@/components/services/argument-editor"
import { scanWorkspace } from "@/lib/projects/browser-client"
import { windowsAbsolutePathSchema } from "@/lib/contracts/projects"
import { serviceCategoryLabels, serviceCategoryOptions, serviceCategorySchema } from "@/lib/contracts/services"
import {
  errors,
  initial,
  newRow,
  repository,
  type Row,
  type Draft,
  type Config,
} from "@/lib/projects/workspace-draft"
import { EnvironmentSummary } from "./workspace-environment"
import { BranchChoice } from "./branch-choice"

export function useWorkspaceReview(path: string, moveFrom?: string) {
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<{ source: string; draft?: Draft }>()
  const source = JSON.stringify([path, moveFrom, version])
  const valid = windowsAbsolutePathSchema.safeParse(path).success
  useEffect(() => {
    if (!valid) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const preview = await scanWorkspace(path, controller.signal, moveFrom)
        if (!controller.signal.aborted)
          setResult({ source, draft: initial(preview) })
      } catch {
        if (!controller.signal.aborted) setResult({ source })
      }
    }, 350)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [valid, path, source, moveFrom])
  const current = result?.source === source ? result : undefined
  return {
    valid,
    draft: current?.draft,
    failed: !!current && !current.draft,
    rescan: () => setVersion((n) => n + 1),
    change: (draft: Draft) =>
      setResult({
        source,
        draft: { ...draft, requestId: crypto.randomUUID() },
      }),
  }
}

export function Summary({
  state,
}: {
  state: ReturnType<typeof useWorkspaceReview>
}) {
  const p = state.draft?.preview
  if (!state.valid) return null
  const total = state.draft?.rows.filter((r) => r.selected).length ?? 0
  const uncertain = p?.applications.filter((a) => a.kind === "uncertain") ?? []
  return (
    <section className="grid gap-1.5 rounded-lg bg-muted/60 px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <FolderTree className="size-4" />
        <strong className="mr-auto">Workspace discovery</strong>
        <Button type="button" variant="ghost" size="sm" onClick={state.rescan}>
          <RefreshCw />
          Rescan
        </Button>
      </div>
      <p role="status">
        {p
          ? p.structure +
            " · " +
            p.applications.filter((a) =>
              ["application", "uncertain"].includes(a.kind)
            ).length +
            " applications · " +
            p.repositories.length +
            " repositories · " +
            total +
            (total === 1 ? " service" : " services") +
            " selected · " +
            p.status
          : state.failed
            ? "Scan failed. Check the directory and retry."
            : "Scanning folder…"}
      </p>
      {p && (p.warnings.length > 0 || uncertain.length > 0) && (
        <details>
          <summary className="cursor-pointer text-amber-800 dark:text-amber-300">
            Review discovery warnings
          </summary>
          {p.warnings.map((w, i) => (
            <p key={i} className="break-all">
              {w.code.toLowerCase().replaceAll("_", " ")} {w.source}
            </p>
          ))}
          {uncertain.map((a) => (
            <p className="break-all" key={a.id}>
              {a.directory} · Check runtime, package manager and command
            </p>
          ))}
        </details>
      )}
    </section>
  )
}

const options = (values: string[]) =>
  values.map((value) => ({ value, label: value }))
const managers = ["npm", "pnpm", "yarn", "bun"]
function Editor({
  row,
  draft,
  patch,
  change,
}: {
  row: Row
  draft: Draft
  patch: (v: Partial<Row>) => void
  change: (d: Draft) => void
}) {
  const { app, config: c, variables } = row
  const repo = repository(draft.preview, c.workingDirectory)
  const update = (fields: Partial<Config>) =>
    patch({ config: { ...c, ...fields } })
  const commands =
    app?.commands.filter(
      (cmd) =>
        (cmd.mode === "service" && cmd.invocation) ||
        (cmd.category === "declared" &&
          cmd.source?.endsWith("package.json") &&
          /^[a-zA-Z0-9_][a-zA-Z0-9_.:@/-]*$/.test(cmd.name))
    ) ?? []
  const manager = managers.includes(c.executable) ? c.executable : ""
  const issues = errors(draft, row)
  const issue = (key: string) =>
    issues[key] && (
      <span className="text-xs text-destructive">{issues[key]}</span>
    )
  const detected = app?.suggestions.find(
    (s) => s.id === row.suggestion
  )?.configuration
  const setVariable = (
    index: number,
    fields: { key?: string; value?: string }
  ) =>
    patch({
      variables: variables.map((v, i) =>
        i === index ? { ...v, ...fields } : v
      ),
    })
  return (
    <div className="grid min-w-0 content-start gap-2 text-sm [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Service configuration</h3>
        <span className="text-xs text-muted-foreground">
          {!row.selected
            ? "Excluded"
            : !detected
              ? "Manual"
              : JSON.stringify(c) === JSON.stringify(detected)
                ? "Detected"
                : "Customized"}
        </span>
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <label>
          Service name
          <Input
            value={c.name}
            maxLength={120}
            onChange={(e) => update({ name: e.target.value })}
          />
          {issue("name")}
        </label>
        <label>
          Category
          <Choice
            label="Category"
            value={c.category}
            options={serviceCategoryOptions}
            onChange={(v) =>
              update({ category: serviceCategorySchema.parse(v) })
            }
          />
        </label>
      </div>
      <label>
        Working directory
        <Input
          value={c.workingDirectory}
          onChange={(e) => update({ workingDirectory: e.target.value })}
        />
        {issue("workingDirectory")}
      </label>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {!draft.preview.move && (
          <label>
            Run profile
            <Choice
              label="Run profile"
              options={options(["None", "Workspace"])}
              value={row.profile ? "Workspace" : "None"}
              onChange={(v) => patch({ profile: v === "Workspace" })}
            />
          </label>
        )}
        {manager || app?.packageManagers.length || !detected ? (
          <label>
            Package manager
            <Choice
              label="Package manager"
              value={manager}
              options={options(managers)}
              onChange={(v) => update({ executable: v })}
            />
          </label>
        ) : null}
      </div>
      {commands.length > 0 && (
        <label>
          Start command
          <Choice
            label="Start command"
            placeholder="Custom command"
            value={
              commands.find(
                (cmd) =>
                  (cmd.invocation?.executable === c.executable &&
                    JSON.stringify(cmd.invocation.args) ===
                      JSON.stringify(c.arguments)) ||
                  (manager &&
                    JSON.stringify(c.arguments) ===
                      JSON.stringify(["run", cmd.name]))
              )?.id ?? ""
            }
            options={commands.map((cmd) => ({
              value: cmd.id,
              label: manager && cmd.source?.endsWith("package.json") ? manager + " run " + cmd.name : cmd.preview ?? cmd.name,
            }))}
            onChange={(id) => {
              const cmd = commands.find((x) => x.id === id)!
              if (cmd.invocation)
                update({
                  executable:
                    manager && managers.includes(cmd.invocation.executable)
                      ? manager
                      : cmd.invocation.executable,
                  arguments: cmd.invocation.args,
                })
              else update({ executable: manager, arguments: ["run", cmd.name] })
            }}
          />
        </label>
      )}
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <label>
          Runtime / executable
          <Input
            value={c.executable}
            onChange={(e) => update({ executable: e.target.value })}
          />
          {issue("executable")}
        </label>
        <label>
          Port to monitor
          <Input
            type="number"
            min={1}
            max={65535}
            value={c.configuredPort ?? ""}
            onChange={(e) =>
              update({
                configuredPort: e.target.value ? Number(e.target.value) : null,
              })
            }
          />
          {issue("configuredPort")}
        </label>
      </div>
      <details className="min-w-0">
        <summary className="cursor-pointer break-all">
          Arguments · {c.arguments.join(" ") || "None"}
        </summary>
        <ArgumentEditor
          id={row.id}
          label="Arguments"
          value={c.arguments}
          onChange={(args) => update({ arguments: args })}
        />
      </details>
      {issue("arguments")}
      {repo ? (
        <div className="grid min-w-0 gap-1">
          Local branch ·{" "}
          {draft.preview.status === "partial"
            ? "unavailable during partial scans"
            : "shared by this working tree"}
          <BranchChoice
            local={repo.local}
            disabled={draft.preview.status !== "complete"}
            current={repo.branch}
            value={draft.branches[repo.id] ?? ""}
            onChange={(target) =>
              change({
                ...draft,
                branches: { ...draft.branches, [repo.id]: target },
              })
            }
          />
          {draft.branches[repo.id] && (
            <p className="text-xs">
              Starting a service switches this working tree if clean.
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          No Git repository detected for this directory.
        </p>
      )}
      <details className="min-w-0">
        <summary className="cursor-pointer">
          Environment variables ({variables.length})
        </summary>
        <div className="mt-2 grid min-w-0 gap-2">
          <Choice
            label="Environment"
            value={row.environment}
            options={options(["DEVELOPMENT", "TESTING"])}
            onChange={(v) =>
              patch({ environment: v === "TESTING" ? v : "DEVELOPMENT" })
            }
          />
          {variables.map((v, i) => (
            <div className="flex min-w-0 gap-1" key={i}>
              <Input
                placeholder="KEY"
                aria-label={"Variable name " + (i + 1)}
                value={v.key}
                onChange={(e) => setVariable(i, { key: e.target.value })}
              />
              <Input
                aria-label={"Variable value " + (i + 1)}
                placeholder="Value"
                autoComplete="new-password"
                type="password"
                value={v.value}
                onChange={(e) => setVariable(i, { value: e.target.value })}
              />
              <Button
                aria-label="Remove variable"
                type="button"
                variant="ghost"
                size="icon"
                onClick={() =>
                  patch({ variables: variables.filter((x) => x !== v) })
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={variables.length >= 64}
            onClick={() =>
              patch({
                variables: [
                  ...variables,
                  { key: "", value: "", locked: false, sensitive: true },
                ],
              })
            }
          >
            <Plus />
            Add variable
          </Button>
        </div>
      </details>
      {issue("variables")}
      {app && <EnvironmentSummary app={app} />}
    </div>
  )
}

export function WorkspaceReview({
  draft,
  change,
}: {
  draft: Draft
  change: (next: Draft) => void
}) {
  const { preview, rows, active } = draft
  const current = rows.find((r) => r.id === active)
  const patch = (row: Row, fields: Partial<Row>) =>
    change({
      ...draft,
      active: row.id,
      rows: rows.map((r) => (r === row ? { ...r, ...fields } : r)),
    })
  const all = (selected: boolean) =>
    change({ ...draft, rows: rows.map((r) => ({ ...r, selected })) })
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const group = row.app?.directory ?? "Manual"
    groups.set(group, [...(groups.get(group) ?? []), row])
  }
  const move = preview.move
  return (
    <div className="grid min-h-0 min-w-0 gap-4 overflow-y-auto md:h-[min(38rem,65dvh)] md:max-h-full md:grid-cols-[minmax(14rem,32%)_minmax(0,1fr)] md:overflow-visible">
      <div className="grid min-w-0 content-start gap-2 p-1 md:overflow-y-auto md:border-r md:pr-3">
        {rows.length > 0 && (
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => all(true)}
            >
              Select all
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => all(false)}
            >
              Deselect all
            </Button>
          </div>
        )}
        {[...groups].map(([name, items]) => (
          <div key={name} className="grid min-w-0 gap-1">
            <p
              className="truncate px-2 text-xs font-medium text-muted-foreground"
              title={name}
            >
              {name === "." ? preview.name : name}
            </p>
            {items.map((row) => (
              <div
                key={row.id}
                className={
                  "flex min-w-0 items-center gap-2 rounded-lg px-2 hover:bg-muted " +
                  (row === current ? "bg-accent text-accent-foreground" : "")
                }
              >
                <Checkbox
                  aria-label={"Include " + row.config.name}
                  checked={row.selected}
                  onCheckedChange={(checked) =>
                    patch(row, { selected: checked === true })
                  }
                />
                <button
                  type="button"
                  className="grid min-w-0 flex-1 rounded py-2 text-left"
                  aria-pressed={row === current}
                  onClick={() => change({ ...draft, active: row.id })}
                >
                  <span className="truncate font-medium">
                    {row.config.name || "Unnamed service"}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {Object.keys(errors(draft, row)).length
                      ? "Configuration required"
                      : [
                          row.app?.technologies.find(
                            (t) => !managers.includes(t.name.toLowerCase())
                          )?.name,
                          row.config.executable,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                    {" · " + serviceCategoryLabels[row.config.category]}
                  </span>
                </button>
                {!row.app && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove manual service"
                    onClick={() => {
                      const rest = rows.filter((r) => r !== row)
                      change({ ...draft, rows: rest, active: rest[0]?.id })
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            ))}
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            const row = newRow(preview.rootPath)
            row.selected = true
            change({ ...draft, rows: [...rows, row], active: row.id })
          }}
        >
          <Plus />
          Add manual service
        </Button>
        <details className="min-w-0 text-xs">
          <summary className="cursor-pointer py-1">Workspace overview</summary>
          {preview.repositories.map((r) => (
            <p key={r.id} className="break-all">
              Git · {r.rootPath} · {r.kind} {r.branch}
            </p>
          ))}
          {preview.applications.map((a) => (
            <details className="mt-2 break-all" key={a.id}>
              <summary className="cursor-pointer">
                {a.directory} · {a.kind}
              </summary>
              <p>{a.technologies.map((t) => t.name).join(", ")}</p>
              {a.packageManagers.map((m, i) => (
                <p key={i}>{m.manager ?? m.status}</p>
              ))}
              {a.commands.map((c) => (
                <p key={c.id}>
                  {c.preview ?? c.name} · {c.purpose} {c.reason}
                </p>
              ))}
              <EnvironmentSummary app={a} />
            </details>
          ))}
        </details>
      </div>
      <div className="min-w-0 p-1 md:overflow-y-auto" key={active}>
        {move && (
          <section className="mb-3 grid gap-2 rounded-md bg-muted p-3 text-xs">
            <strong>Directory change</strong>
            <p>
              Managed services will stop. Retained services keep their commands
              and encrypted variables. Check that you trust the new code.
              Repository preferences and profile branches will reset. Removed
              services lose their variables and commands.
            </p>
            {move.services.map((s) => (
              <p className="break-all" key={s.id}>
                {s.name} ·{" "}
                {s.directory
                  ? "Keep at " +
                    (s.directory.slice(preview.rootPath.length) ||
                      "project root")
                  : "Remove — incompatible path"}
              </p>
            ))}
            {move.profiles.length > 0 && (
              <p>Remove dependent profiles · {move.profiles.join(", ")}</p>
            )}
            <label className="flex items-center gap-2 font-medium">
              <Checkbox
                checked={draft.confirmed}
                onCheckedChange={(v) =>
                  change({ ...draft, confirmed: v === true })
                }
              />
              I confirm these changes and resets.
            </label>
          </section>
        )}
        {current ? (
          <Editor
            row={current}
            draft={draft}
            change={change}
            patch={(fields) => patch(current, fields)}
          />
        ) : (
          <p>
            {move
              ? "No new runnable services detected."
              : "No runnable services detected. Add a manual service or create an empty project."}
          </p>
        )}
      </div>
    </div>
  )
}
