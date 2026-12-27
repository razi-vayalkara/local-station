"use client"

import { useQuery } from "@tanstack/react-query"
import { BookOpen, ExternalLink } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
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
import { Choice } from "@/components/ui/choice"
import type { ReleaseNote } from "@/lib/application-update"
import { ApplicationUpdateDialog } from "./application-update-dialog"

const releases = "https://github.com/razi-vayalkara/local-station/releases"
const bundled: Record<string, string> = {
  "0.1.6":
    "Manage Git branches from a project or service, and use the new Full Stack category for apps that combine frontend and backend code.\n\nSetup now stops managed services and sessions automatically during upgrades. Open Release Notes in the sidebar to revisit what changed.",
  "0.1.5":
    "Review discovered services before importing a workspace. Rescan a project to review changes, manage branches across repositories and start services together using run profiles.",
}

function dismissal(version: string) {
  return "local-station.whats-new.v" + version
}

async function checkInstallation({ signal }: { signal: AbortSignal }) {
  const response = await fetch("/api/release-notes", { signal })
  if (!response.ok) throw new Error("Unable to read the installed version")
  const { version, upgraded }: { version: string; upgraded: boolean } =
    await response.json()
  let announce = false
  try {
    announce = upgraded && !localStorage.getItem(dismissal(version))
  } catch {
    // Storage unavailable. Keep the manual view accessible.
  }
  return { version, announce }
}

type History = { releases: ReleaseNote[]; offline: boolean }

// Render text only. No release content becomes HTML, a URL or an image.
function NotesText({ text }: { text: string }) {
  return (
    <div className="grid gap-3 text-sm leading-relaxed wrap-anywhere">
      {text.split(/\n\s*\n/).map((block, i) => {
        if (/^#{1,4} /.test(block))
          return (
            <h3 key={i} className="font-semibold">
              {block.replace(/^#+ /, "")}
            </h3>
          )
        const lines = block.split("\n")
        if (lines.every((line) => /^[-*] /.test(line)))
          return (
            <ul key={i} className="list-disc space-y-1.5 pl-5">
              {lines.map((line, index) => (
                <li key={index}>{line.slice(2)}</li>
              ))}
            </ul>
          )
        return (
          <p key={i} className="whitespace-pre-wrap">
            {block}
          </p>
        )
      })}
    </div>
  )
}

export function ReleaseNotes() {
  const [selected, select] = useState<string>()
  const [closed, setClosed] = useState(false)
  const installation = useQuery({
    queryKey: ["installed-release"],
    queryFn: checkInstallation,
    staleTime: Infinity,
    retry: false,
  })
  const version = installation.data?.version
  const announce = !!installation.data?.announce && !closed
  const open = announce || selected !== undefined
  const history = useQuery({
    queryKey: ["release-history"],
    enabled: open,
    queryFn: async ({ signal }): Promise<History> => {
      const response = await fetch("/api/release-notes?history=1", { signal })
      if (!response.ok) throw new Error("Unable to load release history")
      const result: History = await response.json()
      try {
        const key = "local-station.release-history"
        if (!result.offline && result.releases.length)
          localStorage.setItem(
            key,
            JSON.stringify(result.releases.slice(0, 20))
          )
        else if (result.offline) {
          const cached: ReleaseNote[] = JSON.parse(
            localStorage.getItem(key) ?? "[]"
          )
          if (Array.isArray(cached))
            result.releases = cached.filter(
              (item) =>
                typeof item?.version === "string" &&
                /^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(item.version) &&
                typeof item.notes === "string" &&
                typeof item.published === "string"
            )
        }
      } catch {
        // The bundled summary is independent of browser storage.
      }
      return result
    },
    staleTime: 300000,
    retry: false,
  })
  const active = selected || version
  const entries = history.data?.releases ?? []
  const entry = entries.find((item) => item.version === active)
  const versions = Array.from(
    new Set(
      [version, active, ...entries.map((r) => r.version)].filter(
        (v): v is string => !!v
      )
    )
  )
  const summary = active && bundled[active]
  function close() {
    if (announce && version) {
      try {
        localStorage.setItem(dismissal(version), "1")
      } catch {
        /* session only */
      }
    }
    setClosed(true)
    select(undefined)
  }

  return (
    <>
      <ApplicationUpdateDialog blocked={installation.isPending || open} />
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? select(version ?? "") : close())}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-10 text-muted-foreground"
                aria-label="Release Notes"
              >
                <BookOpen className="size-5" />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent side="right">Release Notes</TooltipContent>
        </Tooltip>
        <DialogContent className="max-h-[calc(100dvh-2rem)] min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl">
          <DialogHeader className="min-w-0 pr-6">
            <DialogTitle>
              {announce ? "What's new in v" + version : "Release Notes"}
            </DialogTitle>
            <DialogDescription>
              {version
                ? "Installed · Local Station v" + version
                : "Installed version unavailable"}
            </DialogDescription>
            {!announce && active && (
              <Choice
                label="Release version"
                value={active}
                options={versions.map((v) => ({
                  value: v,
                  label: "v" + v + (v === version ? " · Installed" : ""),
                }))}
                onChange={select}
              />
            )}
          </DialogHeader>
          <section
            tabIndex={0}
            aria-label="Release details"
            className="grid min-w-0 gap-3 overflow-y-auto overscroll-contain rounded-lg border bg-muted/30 p-4 focus-visible:outline-ring"
          >
            {entry && (
              <p className="text-xs text-muted-foreground">
                Published {entry.published.slice(0, 10)}
              </p>
            )}
            {(history.data?.offline || history.isError) && (
              <p role="status" className="text-xs text-muted-foreground">
                GitHub is unavailable. Showing locally available information.
              </p>
            )}
            <NotesText
              text={
                entry?.notes ||
                summary ||
                (history.isFetching
                  ? "Loading release notes…"
                  : "No notes are available for this version.")
              }
            />
            {!entry?.notes && summary && (
              <span className="text-xs text-muted-foreground">
                Included release summary
              </span>
            )}
          </section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button asChild variant="outline" size="sm">
              <a
                href={entry ? releases + "/tag/v" + entry.version : releases}
                target="_blank"
                rel="noopener noreferrer"
              >
                View on GitHub <ExternalLink />
              </a>
            </Button>
            <Button type="button" size="sm" onClick={close}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
