"use client"

import { useQuery } from "@tanstack/react-query"
import { RotateCw } from "lucide-react"
import {
  Activity,
  Folder,
  Info,
  Plug,
  ScrollText,
  Settings2,
  SquareTerminal,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { createContext, useContext, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { FolderBrowse } from "@/components/projects/folder-browse"
import { Input } from "@/components/ui/input"
import {
  validateDirectory,
  ProjectApiError,
} from "@/lib/projects/browser-client"
import { useTheme } from "next-themes"
import type { ReactNode } from "react"
import { RuntimeShutdown } from "./runtime-shutdown"

import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { fetchDaemonStatus } from "@/lib/daemon/browser-client"
import {
  setPreference,
  usePreferences,
  type Preferences,
} from "@/lib/preferences"

function formatUptime(value?: number) {
  if (value === undefined) return "Unavailable"
  const minutes = Math.floor(value / 60)
  const hours = Math.floor(minutes / 60)
  if (hours) return `${hours}h ${minutes % 60}m`
  if (minutes) return `${minutes}m ${Math.floor(value % 60)}s`
  return `${Math.floor(value)}s`
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 border-b py-2 last:border-0 sm:grid-cols-[12rem_1fr]">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words sm:text-right">{value}</dd>
    </div>
  )
}

function PreferenceSelect<Key extends keyof Preferences>({
  id,
  label,
  preference,
  description,
  children,
}: {
  id: string
  label: string
  preference: Key
  description?: string
  children: ReactNode
}) {
  const { preferences } = usePreferences()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <Label htmlFor={id} className="font-medium">
        {label}
      </Label>
      {description && (
        <p id={`${id}-description`} className="text-muted-foreground">
          {description}
        </p>
      )}
      <Select
        value={String(preferences[preference])}
        onValueChange={(value) => {
          const parsed =
            typeof preferences[preference] === "number" ? Number(value) : value
          setPreference(preference, parsed as Preferences[Key])
        }}
      >
        <SelectTrigger
          id={id}
          className="max-w-full border-transparent shadow-none"
          aria-describedby={description ? `${id}-description` : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  )
}
const RuntimeContext = createContext({
  applicationVersion: "",
  launcherManaged: false,
})
export function SettingsRuntime({
  children,
  value,
}: {
  children: ReactNode
  value: { applicationVersion: string; launcherManaged: boolean }
}) {
  return (
    <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>
  )
}
const sections = {
  General: Settings2,
  Projects: Folder,
  Terminal: SquareTerminal,
  Logs: ScrollText,
  Connection: Plug,
  Runtime: Activity,
  About: Info,
}
type Section = keyof typeof sections

export function SettingsDialog({
  children,
  initial = "General",
  standalone = false,
}: {
  children?: ReactNode
  initial?: Section
  standalone?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(standalone)
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        if (!value && standalone) router.replace("/projects")
      }}
    >
      {children && <DialogTrigger asChild>{children}</DialogTrigger>}
      <DialogContent className="h-[min(32rem,calc(100dvh-2rem))] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-3xl sm:grid-cols-[12rem_minmax(0,1fr)] sm:grid-rows-1">
        <SettingsPanel
          initial={initial}
          onSaved={() => {
            if (initial === "Projects") setOpen(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function BasePath({ onSaved }: { onSaved: () => void }) {
  const { preferences } = usePreferences()
  const [path, setPath] = useState(preferences.projectBasePath)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState("")
  async function save() {
    setPending(true)
    try {
      const directory = await validateDirectory(path.trim())
      setPreference("projectBasePath", directory.displayPath)
      setPath(directory.displayPath)
      setMessage("Base path saved.")
      onSaved()
    } catch (error) {
      setMessage(
        error instanceof ProjectApiError
          ? error.message
          : "Unable to validate this directory."
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="grid gap-3">
      <Label htmlFor="project-base" className="font-medium">
        Default base path
      </Label>
      <div className="flex gap-2">
        <Input
          id="project-base"
          className="min-w-0 font-mono"
          value={path}
          placeholder={"E:\\DEV"}
          disabled={pending}
          onChange={(e) => {
            setPath(e.target.value)
            setMessage("")
          }}
        />
        <FolderBrowse
          value={path}
          onSelect={(value) => {
            setPath(value)
            setMessage("")
          }}
          disabled={pending}
        />
      </div>
      <p className="text-muted-foreground">
        Choose an existing folder for new projects. Changing it leaves existing
        projects in place.
      </p>
      <div className="flex items-center justify-between gap-3">
        <span role="status">{message}</span>
        <Button type="button" onClick={save} disabled={pending || !path.trim()}>
          {pending ? "Checking…" : "Save path"}
        </Button>
      </div>
    </div>
  )
}

function SettingsPanel({
  initial,
  onSaved,
}: {
  initial: Section
  onSaved: () => void
}) {
  const { applicationVersion, launcherManaged } = useContext(RuntimeContext)
  const [section, setSection] = useState(initial)
  const { theme, setTheme } = useTheme()
  const { preferences, persistenceAvailable } = usePreferences()
  const query = useQuery({
    enabled: ["Connection", "Runtime", "About"].includes(section),
    queryKey: ["daemon", "status"],
    queryFn: ({ signal }) => fetchDaemonStatus(signal),
    refetchInterval: 15_000,
    retry: 1,
  })
  const status = query.data
  const daemon = status?.diagnostics

  return (
    <>
      <nav aria-label="Settings" className="bg-muted/60 p-3 sm:py-5">
        <DialogTitle className="px-3 pb-3">Settings</DialogTitle>
        <DialogDescription className="sr-only">
          Manage local preferences and inspect runtime health.
        </DialogDescription>
        <div className="hidden sm:grid sm:gap-1">
          {(Object.keys(sections) as Section[]).map((key) => {
            const Icon = sections[key]
            return (
              <Button
                key={key}
                type="button"
                variant={section === key ? "secondary" : "ghost"}
                aria-current={section === key ? "page" : undefined}
                className="h-10 justify-start gap-3 rounded-lg aria-[current=page]:bg-foreground/10"
                onClick={() => setSection(key)}
              >
                <Icon />
                {key}
              </Button>
            )
          })}
        </div>
        <Select
          value={section}
          onValueChange={(value) => setSection(value as Section)}
        >
          <SelectTrigger
            aria-label="Settings section"
            className="w-full sm:hidden"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.keys(sections).map((key) => (
              <SelectItem key={key} value={key}>
                {key}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </nav>
      <div
        key={section}
        className="min-h-0 min-w-0 overflow-y-auto p-5 sm:px-7"
      >
        <h2 className="mb-2 border-b pb-4 text-lg font-semibold">{section}</h2>
        <div className="divide-y [&>*]:py-3 [&>label]:flex-row-reverse [&>label]:justify-between">
          {section === "General" && (
            <>
              <div className="flex items-center justify-between text-sm">
                <Label htmlFor="theme" className="font-medium">
                  Theme
                </Label>
                <Select value={theme ?? "system"} onValueChange={setTheme}>
                  <SelectTrigger
                    id="theme"
                    className="border-transparent shadow-none"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="light">Light</SelectItem>
                    <SelectItem value="dark">Dark</SelectItem>
                    <SelectItem value="system">System</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <PreferenceSelect
                id="file-picker"
                label="File picker"
                preference="filePickerMode"
              >
                <SelectItem value="custom">Local Station Explorer</SelectItem>
                <SelectItem value="native">System Default</SelectItem>
              </PreferenceSelect>
            </>
          )}
          {section === "Projects" && <BasePath onSaved={onSaved} />}
          {section === "Terminal" && (
            <>
              <PreferenceSelect
                id="terminal-font-size"
                label="Terminal font size"
                preference="terminalFontSize"
              >
                {[11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}px
                  </SelectItem>
                ))}
              </PreferenceSelect>
              <PreferenceSelect
                id="terminal-cursor"
                label="Terminal cursor"
                preference="terminalCursorStyle"
              >
                <SelectItem value="block">Block</SelectItem>
                <SelectItem value="bar">Bar</SelectItem>
                <SelectItem value="underline">Underline</SelectItem>
              </PreferenceSelect>
              <PreferenceSelect
                id="terminal-scrollback"
                label="Terminal client scrollback"
                preference="terminalScrollback"
              >
                <SelectItem value="500">500 lines</SelectItem>
                <SelectItem value="1000">1,000 lines</SelectItem>
                <SelectItem value="2500">2,500 lines</SelectItem>
                <SelectItem value="5000">5,000 lines (maximum)</SelectItem>
              </PreferenceSelect>
              <Label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={preferences.terminalCursorBlink}
                  onCheckedChange={(checked) =>
                    setPreference("terminalCursorBlink", checked)
                  }
                />
                Blink terminal cursor
              </Label>
            </>
          )}
          {section === "Logs" && (
            <>
              <Label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={preferences.logTimestamps}
                  onCheckedChange={(checked) =>
                    setPreference("logTimestamps", checked)
                  }
                />
                Show log timestamps
              </Label>
              <Label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={preferences.logWordWrap}
                  onCheckedChange={(checked) =>
                    setPreference("logWordWrap", checked)
                  }
                />
                Wrap log output
              </Label>
            </>
          )}
          {section === "Connection" && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">Daemon connection</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Read-only configuration managed by the runtime environment.
                    Changes require a restart.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={query.isFetching}
                  onClick={() => void query.refetch({ cancelRefetch: true })}
                >
                  <RotateCw />
                  Retry
                </Button>
              </div>
              <dl>
                <Row
                  label="Status"
                  value={
                    query.isPending
                      ? "Checking"
                      : query.isError
                        ? "Status gateway unavailable"
                        : (status?.message ?? "Unavailable")
                  }
                />
                <Row
                  label="Configured endpoint"
                  value={
                    status?.connection
                      ? `${status.connection.host}:${status.connection.port}`
                      : "Not configured"
                  }
                />
                <Row
                  label="Last check"
                  value={
                    status
                      ? new Date(status.observedAt).toLocaleString()
                      : "Not completed"
                  }
                />
                <Row
                  label="Configuration ownership"
                  value="Environment managed; credentials are never shown"
                />
              </dl>
            </section>
          )}
          {section === "Runtime" && (
            <section className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold">Runtime diagnostics</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Bounded, read-only information from the current web and daemon
                  processes.
                </p>
              </div>
              <dl>
                <Row
                  label="Database readiness"
                  value={
                    status?.state === "connected"
                      ? "Available"
                      : status?.state === "degraded"
                        ? "Unavailable"
                        : "Unknown"
                  }
                />
                <Row
                  label="Active managed services"
                  value={
                    daemon
                      ? String(daemon.activeManagedServices)
                      : "Unavailable"
                  }
                />
                <Row
                  label="Active terminal sessions"
                  value={
                    daemon
                      ? String(daemon.activeTerminalSessions)
                      : "Unavailable"
                  }
                />
                <Row
                  label="Daemon instance"
                  value={daemon?.instanceId ?? "Unavailable"}
                />
                <Row
                  label="Daemon uptime"
                  value={formatUptime(status?.uptimeSeconds)}
                />
                <Row
                  label="Web uptime"
                  value={formatUptime(status?.webRuntime.uptimeSeconds)}
                />
              </dl>
              {launcherManaged && <RuntimeShutdown />}
            </section>
          )}
          {section === "About" && (
            <section className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold">About Local Station</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Local Windows development control plane. This build is not a
                  remotely hosted or sandboxed environment.
                </p>
              </div>
              <dl>
                <Row label="Application version" value={applicationVersion} />
                <Row
                  label="Web runtime"
                  value={`${status?.webRuntime.nodeVersion ?? "Unavailable"} · ${status?.webRuntime.platform ?? "unknown"}/${status?.webRuntime.architecture ?? "unknown"}`}
                />
                <Row
                  label="Daemon runtime"
                  value={
                    daemon
                      ? `${status?.version ?? "Unknown"} · ${daemon.nodeVersion} · ${status?.platform ?? "unknown"}/${daemon.architecture}`
                      : "Unavailable"
                  }
                />
                <Row
                  label="Security boundary"
                  value="Loopback authenticated local tool; not Windows-user isolation"
                />
              </dl>
            </section>
          )}
        </div>
        {["General", "Terminal", "Logs", "Projects"].includes(section) && (
          <p className="mt-4 text-xs text-muted-foreground">
            {persistenceAvailable
              ? "Preferences are stored in this browser."
              : "Storage unavailable. Changes last for this session only."}
          </p>
        )}
      </div>
    </>
  )
}
