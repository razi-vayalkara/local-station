"use client"

import { useMutation, useQuery } from "@tanstack/react-query"
import { ExternalLink, Globe } from "lucide-react"
import Image from "next/image"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  browserTarget,
  type BrowserId,
  type DevelopmentPort,
} from "@/lib/contracts/ports"
import {
  fetchDevelopmentPorts,
  fetchBrowserIcons,
  openPort,
  portKeys,
} from "@/lib/ports/browser-client"

const browserNames: Record<BrowserId, string> = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  firefox: "Firefox",
  brave: "Brave",
  vivaldi: "Vivaldi",
  opera: "Opera",
}

export function OpenBrowser({
  port,
  browsers = [],
  service = false,
  compact = false,
}: {
  port: DevelopmentPort
  browsers?: BrowserId[]
  service?: boolean
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const { data: icons } = useQuery({
    queryKey: ["browser-icons", browsers],
    queryFn: ({ signal }) => fetchBrowserIcons(signal),
    enabled: browsers.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const [choice, setChoice] = useState<BrowserId | null>(null)
  const selected = choice && browsers.includes(choice) ? choice : null
  const preferredBrowser = choice && browsers.includes(choice) ? choice : browsers[0]
  const triggerIcon = preferredBrowser ? icons?.[preferredBrowser] : undefined
  const launch = useMutation({
    mutationFn: openPort,
    retry: false,
    onSuccess: () => {
      setOpen(false)
    },
  })
  const action = port.webUrl ? "Open browser" : "Open as HTTP"
  const label = service ? `${action} on port ${port.port}` : action
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (launch.isPending) return
        launch.reset()
        setChoice(null)
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={compact ? "icon" : "sm"}
          aria-label={label}
          title={label}
          disabled={launch.isPending}
        >
          {triggerIcon ? (
            <Image
              src={`data:image/png;base64,${triggerIcon}`}
              alt=""
              width={16}
              height={16}
              unoptimized
              data-icon="inline-start"
            />
          ) : (
            <ExternalLink data-icon="inline-start" />
          )}
          {!compact && label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Open in browser</DialogTitle>
          <DialogDescription>
            Choose a browser to open {browserTarget(port)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!launch.isPending)
              launch.mutate({
                listenerId: port.id,
                browser: selected ?? undefined,
              })
          }}
        >
          <div className="grid min-w-0 gap-4">
            <fieldset
              className="grid max-h-72 gap-2 overflow-y-auto p-1"
              disabled={launch.isPending}
            >
              <legend className="sr-only">Available browsers</legend>
              {[null, ...browsers].map((id) => (
                <label
                  key={id ?? "default"}
                  className="flex min-w-0 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent"
                >
                  <input
                    type="radio"
                    name="browser"
                    value={id ?? "default"}
                    className="size-4 shrink-0 accent-primary"
                    checked={selected === id}
                    onChange={() => setChoice(id)}
                  />
                  {id && icons?.[id] ? (
                    <Image
                      src={`data:image/png;base64,${icons[id]}`}
                      alt=""
                      width={24}
                      height={24}
                      unoptimized
                      className="shrink-0"
                    />
                  ) : (
                    <Globe
                      aria-hidden="true"
                      className="size-6 shrink-0 text-muted-foreground"
                    />
                  )}
                  <span>{id ? browserNames[id] : "Default browser"}</span>
                </label>
              ))}
            </fieldset>
            {launch.isError && (
              <p role="alert" className="text-sm text-destructive">
                {launch.error.message}
              </p>
            )}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button
                type="button"
                variant="outline"
                disabled={launch.isPending}
              >
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={launch.isPending}>
              {launch.isPending ? "Opening…" : "Open browser"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ServiceBrowserActions({
  executionId,
  compact,
  preferredListenerId,
}: {
  executionId: string
  compact: boolean
  preferredListenerId?: string
}) {
  const ports = useQuery({
    queryKey: portKeys.development(),
    queryFn: ({ signal }) => fetchDevelopmentPorts(undefined, signal),
    retry: false,
    refetchInterval: 5_000,
  })
  if (ports.isError || ports.isPaused || !ports.isFetchedAfterMount) return null
  return ports.data?.listeners.map((port) =>
    (!preferredListenerId || port.id === preferredListenerId) &&
    browserTarget(port) &&
    port.ownership.kind === "MANAGED" &&
    port.ownership.executionId === executionId ? (
      <OpenBrowser
        key={port.id}
        port={port}
        browsers={ports.data.browsers}
        service
        compact={compact}
      />
    ) : null
  )
}
