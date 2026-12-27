"use client"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { BranchChoice } from "./branch-choice"
import { useConfirm } from "@/components/ui/use-confirm"
import { useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { GitBranch, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { sourceControl } from "@/lib/projects/browser-client"
import type { Repository, SourceRequest } from "@/lib/contracts/source-control"

const key = (projectId: string) =>
  ["projects", projectId, "source-control"] as const
function useSource(projectId: string, poll: boolean) {
  return useQuery({
    queryKey: key(projectId),
    queryFn: ({ signal }) =>
      sourceControl({ action: "status", projectId }, signal),
    staleTime: 10000,
    refetchInterval: poll ? 30000 : false,
    retry: false,
  })
}
function branch(repo: Repository) {
  return repo.branch ?? "Detached HEAD · " + repo.head?.slice(0, 8)
}

export function ServiceBranch({
  projectId,
  serviceId,
  standalone = false,
}: {
  projectId: string
  serviceId: string
  standalone?: boolean
}) {
  const query = useSource(projectId, standalone)
  const repo = query.data?.repositories.find((r) =>
    r.services.some((s) => s.id === serviceId)
  )
  if (!repo || query.isError) return null
  return (
    <span
      title={branch(repo) + " · " + repo.root}
      className="inline-flex max-w-full min-w-0 items-center gap-1 text-xs text-muted-foreground"
    >
      <GitBranch className="size-3 shrink-0" />
      <span className="truncate">{branch(repo)}</span>
    </span>
  )
}

function RepositoryRow({
  repo,
  disabled,
  onSwitch,
  onPrefer,
}: {
  repo: Repository
  disabled: boolean
  onPrefer: (target: string | null) => void
  onSwitch: (target: string) => void
}) {
  const { confirm, confirmation } = useConfirm()
  const [target, setTarget] = useState(repo.preferred ?? "")
  const blocked =
    disabled || repo.busy || repo.dirty || repo.untracked || !repo.head
  const labels = [
    repo.dirty && "Tracked changes",
    repo.untracked && "Untracked files",
    repo.busy && "Git operation in progress",
    !repo.head && "No commits",
  ].filter(Boolean)
  return (
    <article className="grid min-w-0 gap-2 border-t py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 font-medium">
          <GitBranch className="size-4 shrink-0" />
          <span className="break-all">{branch(repo)}</span>
        </h3>
        <span
          className={
            labels.length
              ? "text-amber-600 dark:text-amber-400"
              : "text-muted-foreground"
          }
        >
          {labels.join(" · ") || "Clean"}
        </span>
      </div>
      <p
        title={repo.root}
        className="font-mono text-xs break-all text-muted-foreground"
      >
        {repo.root.split(/[\\/]/).filter(Boolean).at(-1) ?? repo.root} ·{" "}
        {repo.kind}
      </p>
      {repo.upstream && (
        <p className="break-all">
          {repo.upstream} · {repo.ahead} ahead · {repo.behind} behind
        </p>
      )}
      {repo.applications.length > 0 && (
        <p className="break-all">
          Applications ·{" "}
          {repo.applications
            .map((a) => (a === "." ? "Repository root" : a))
            .join(", ")}
        </p>
      )}
      {repo.services.length > 0 && (
        <p className="break-all">
          Services · {repo.services.map((s) => s.name).join(", ")}
        </p>
      )}
      {(repo.services.length > 1 || repo.applications.length > 1) && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Shared working tree. Branch changes affect all applications and
          services listed here.
        </p>
      )}
      {confirmation}
      <BranchChoice
        name={"Local branch for " + repo.root}
        current={repo.branch}
        value={target}
        onChange={setTarget}
        disabled={disabled}
        local={repo.local.map((b) => b.name)}
      >
        <Button
          type="button"
          size="sm"
          disabled={disabled || target === (repo.preferred ?? "")}
          onClick={() => onPrefer(target || null)}
        >
          Save preference
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={blocked || !target || target === repo.branch}
          onClick={async () => {
            if (
              await confirm(
                "Switch the entire working tree at " +
                  repo.root +
                  " from " +
                  branch(repo) +
                  " to " +
                  target +
                  "? This affects all applications and services in this repository."
              )
            )
              onSwitch(target)
          }}
        >
          Switch branch
        </Button>
      </BranchChoice>
      <p className="text-xs wrap-anywhere text-muted-foreground">
        On start · {repo.preferred ?? "Keep current branch"}. A saved preference
        switches this entire working tree when clean. Explicit profile branches
        take priority.
      </p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">
          Local branches ({repo.local.length}) · Remote-tracking branches (
          {repo.remote.length})
        </summary>
        <p className="mt-2 break-all">
          Local · {repo.local.map((b) => b.name).join(", ") || "None"}
        </p>
        <p className="break-all">
          Remotes · {repo.remotes.join(", ") || "None"}
        </p>
        <p className="break-all">
          Remote-tracking · {repo.remote.join(", ") || "None"}
        </p>
      </details>
    </article>
  )
}

export function SourceControl({
  projectId,
  service,
}: {
  projectId: string
  service?: { id: string; name: string }
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const label = service
    ? "Source Control for " + service.name
    : "Source Control"
  const client = useQueryClient()
  const query = useSource(projectId, !service)
  const mutation = useMutation({
    mutationFn: (input: SourceRequest) => sourceControl(input),
    onMutate: () => client.cancelQueries({ queryKey: key(projectId) }),
    onSuccess: (data) => client.setQueryData(key(projectId), data),
    onSettled: (_data, _error, input) => {
      if (input.action !== "status")
        void client.invalidateQueries({ queryKey: ["projects"] })
    },
    retry: false,
  })
  const busy = query.isFetching || mutation.isPending
  const state = query.data
  const repositories = state?.repositories.filter(
    (repo) => !service || repo.services.some((s) => s.id === service.id)
  )
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open && !busy) {
          mutation.reset()
          void query.refetch()
        }
      }}
    >
      {service ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={label}
              >
                <GitBranch />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ) : (
        <DialogTrigger asChild>
          <Button type="button" variant="ghost">
            <GitBranch />
            Source Control
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          title.current?.focus()
        }}
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-2xl"
      >
        <DialogHeader className="min-w-0 pr-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle ref={title} tabIndex={-1} className="outline-none">
              Source Control
            </DialogTitle>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                mutation.mutate({ action: "status", projectId, refresh: true })
              }
            >
              <RefreshCw className={busy ? "animate-spin" : ""} />
              Refresh
            </Button>
          </div>
          <DialogDescription className="wrap-anywhere">
            {service
              ? "Working tree for " + service.name
              : "All project repositories, including those without services."}
          </DialogDescription>
        </DialogHeader>
        <section
          aria-label="Source Control"
          className="min-w-0 overflow-y-auto overscroll-contain px-1"
        >
          {query.isPending && (
            <p role="status" className="pb-4 text-sm">
              Checking local repositories…
            </p>
          )}
          {(mutation.error || query.error) && (
            <p role="alert" className="pb-4 text-sm text-destructive">
              {(mutation.error ?? query.error)?.message}
            </p>
          )}
          {state && !state.available && (
            <p className="pb-4 text-sm">
              Git is unavailable. Services can still run.
            </p>
          )}
          {state?.partial && (
            <p className="pb-4 text-sm">
              Some repository information is unavailable. Switching is disabled
              until a complete refresh.
            </p>
          )}
          {state?.available && !state.partial && !repositories?.length && (
            <p className="pb-4 text-sm text-muted-foreground">
              {service
                ? "No Git working tree found for this service."
                : "No Git working trees found."}
            </p>
          )}
          {state &&
            repositories?.map((repo) => (
              <RepositoryRow
                key={repo.id + repo.revision + repo.preferred}
                onPrefer={(target) =>
                  mutation.mutate({
                    action: "prefer",
                    projectId,
                    repository: repo.id,
                    revision: repo.revision,
                    target,
                  })
                }
                repo={repo}
                disabled={busy || state.partial || query.isError}
                onSwitch={(target) =>
                  mutation.mutate({
                    action: "switch",
                    projectId,
                    repository: repo.id,
                    revision: repo.revision,
                    target,
                    confirmed: true,
                  })
                }
              />
            ))}
        </section>
      </DialogContent>
    </Dialog>
  )
}
