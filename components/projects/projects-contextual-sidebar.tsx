"use client"

import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Ellipsis,
  FolderOpen,
  FolderPlus,
  GripVertical,
  LoaderCircle,
  PanelLeftClose,
  Pencil,
  Play,
  Plus,
  RotateCw,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { RemoveProjectDialog } from "@/components/projects/remove-project-dialog"
import { useProjectManagementDialogs } from "@/components/projects/project-management-dialogs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  aggregateProjectRuntime,
  moveSidebarProject,
  orderSidebarProjects,
  projectIdFromPathname,
  type ProjectRuntimePresentation,
} from "@/lib/app-shell/sidebar-presentation"
import type { DaemonConnectionState } from "@/lib/contracts/daemon"
import type { ProjectSummary } from "@/lib/contracts/projects"
import { fetchDaemonStatus } from "@/lib/daemon/browser-client"
import { setPreference, usePreferences } from "@/lib/preferences"
import {
  fetchProjects,
  projectKeys,
  ProjectApiError,
} from "@/lib/projects/browser-client"
import {
  fetchProjectRuntime,
  operateProject,
  runtimeKeys,
  RuntimeApiError,
} from "@/lib/services/runtime-browser-client"
import { cn } from "@/lib/utils"

const projectRowClass =
  "flex h-9 min-w-0 items-center gap-2 rounded-md px-2 pr-9 text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring"

const indicatorClass: Record<ProjectRuntimePresentation["state"], string> = {
  unavailable: "bg-muted-foreground/50",
  loading: "bg-amber-500 animate-pulse motion-reduce:animate-none",
  none: "border border-muted-foreground/50 bg-transparent",
  failed: "bg-destructive",
  transitioning: "bg-amber-500",
  running: "bg-emerald-500",
  stopped: "bg-muted-foreground",
  partial: "bg-amber-500",
}

function RuntimeIndicator({ status }: { status: ProjectRuntimePresentation }) {
  return (
    <span className="shrink-0" title={status.label}>
      <span
        aria-hidden="true"
        className={cn(
          "block size-2 rounded-full",
          indicatorClass[status.state]
        )}
      />
      <span className="sr-only">{status.label}</span>
    </span>
  )
}

const projectCollision: CollisionDetection = (args) => {
  const { pointerCoordinates: pointer, droppableRects, active } = args
  if (!pointer) {
    const [hit] = closestCenter(args)
    const row = hit && droppableRects.get(hit.id)
    const source = droppableRects.get(active.id)
    return row && source
      ? [{ id: hit.id, data: { after: row.top > source.top } }]
      : []
  }
  const scroller = args.droppableContainers[0]?.node.current
    ?.closest("[data-project-sidebar-scroll]")
    ?.getBoundingClientRect()
  if (
    !scroller ||
    pointer.x < scroller.left ||
    pointer.x > scroller.right ||
    pointer.y < scroller.top ||
    pointer.y > scroller.bottom
  )
    return []
  // Keep the rows stationary. The pointer's position within a row picks its edge.
  let nearest
  let distance = Infinity
  for (const [id, rect] of droppableRects) {
    const offset = pointer.y - (rect.top + rect.height / 2)
    if (Math.abs(offset) < distance) {
      distance = Math.abs(offset)
      nearest = { id, data: { after: offset >= 0 } }
    }
  }
  return nearest ? [nearest] : []
}

const projectKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { context, currentCoordinates }
) => {
  if (event.code !== "ArrowUp" && event.code !== "ArrowDown") return
  event.preventDefault()
  const down = event.code === "ArrowDown"
  const current = context.over && context.droppableRects.get(context.over.id)
  if (!current) return
  const offsets = [...context.droppableRects.values()]
    .map((row) => row.top - current.top)
    .filter((offset) => (down ? offset > 0 : offset < 0))
  if (!offsets.length) return
  return {
    x: currentCoordinates.x,
    y:
      currentCoordinates.y +
      (down ? Math.min(...offsets) : Math.max(...offsets)),
  }
}

function ProjectDragPreview({ projects }: { projects: ProjectSummary[] }) {
  const { active } = useDndContext()
  if (!active) return null
  // Keep the preview clear of the line's leading dot and the drawer's clipping.
  return createPortal(
    <DragOverlay dropAnimation={null} className="pointer-events-none">
      <div className="flex h-8 w-fit max-w-[85%] translate-x-10 items-center gap-2 rounded-md bg-popover/90 px-2 text-sm text-popover-foreground shadow-lg ring-1 ring-blue-500/50">
        <FolderOpen className="size-4 shrink-0" />
        <span className="truncate">
          {projects.find((project) => project.id === active.id)?.name}
        </span>
      </div>
    </DragOverlay>,
    document.body
  )
}

function ProjectDropLine({ id }: { id: string }) {
  const { collisions, active } = useDndContext()
  const hit = collisions?.[0]
  if (hit?.id !== id || active?.id === id) return null
  return (
    <span
      aria-hidden="true"
      data-project-drop-line={hit.data?.after ? "after" : "before"}
      className={cn(
        "pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-blue-500 before:absolute before:-top-0.5 before:size-1.5 before:rounded-full before:bg-blue-500",
        hit.data?.after ? "-bottom-0.5" : "-top-0.5"
      )}
    />
  )
}

function ProjectRow({
  project,
  selected,
  daemonState,
  onNavigate,
  onEdit,
  canReorder,
}: {
  project: ProjectSummary
  selected: boolean
  daemonState?: DaemonConnectionState
  onNavigate?(): void
  onEdit(projectId: string): void
  canReorder: boolean
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } =
    useDraggable({ id: project.id, disabled: !canReorder })
  const { setNodeRef: setDropRef } = useDroppable({ id: project.id })
  const client = useQueryClient()
  const [menuOpen, setMenuOpen] = useState(false)
  const [operationMessage, setOperationMessage] = useState("")
  const runtime = useQuery({
    queryKey: runtimeKeys.project(project.id),
    queryFn: ({ signal }) => fetchProjectRuntime(project.id, signal),
    enabled: selected,
    retry: 1,
    staleTime: 2_000,
    refetchInterval: false,
  })
  const status = aggregateProjectRuntime({
    serviceCount: project.serviceCount,
    summary: runtime.data?.summary,
    daemonState,
    pending: runtime.isPending && selected,
    error: runtime.isError,
    dataUpdatedAt: runtime.dataUpdatedAt,
  })
  const summary = runtime.data?.summary
  const reliable = !["unavailable", "loading"].includes(status.state)
  const lifecycle = useMutation({
    mutationFn: (operation: "start" | "stop") =>
      operateProject(project.id, operation),
    retry: false,
    onSuccess: (result) => {
      const failures = result.results.flatMap((item) =>
        item.error ? [item.error.message] : []
      )
      setOperationMessage(
        failures.length
          ? `${project.name}: ${failures.join(" ")}`
          : `${project.name} services updated.`
      )
    },
    onError: (error) =>
      setOperationMessage(
        error instanceof RuntimeApiError
          ? error.message
          : "The project operation failed."
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: runtimeKeys.project(project.id) }),
  })

  return (
    <li
      ref={setDropRef}
      className="group relative"
      data-project-navigation-item
    >
      <ProjectDropLine id={project.id} />
      <Link
        ref={setNodeRef}
        draggable={false}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse") listeners?.onPointerDown(event)
        }}
        href={`/projects/${project.id}`}
        aria-current={selected ? "page" : undefined}
        title={project.name}
        onClick={onNavigate}
        className={cn(
          projectRowClass,
          isDragging && "opacity-40",
          selected && "bg-sidebar-accent text-sidebar-accent-foreground"
        )}
      >
        <FolderOpen
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0",
            canReorder &&
              "group-focus-within:invisible group-hover:invisible pointer-coarse:invisible"
          )}
        />
        <span className="min-w-0 flex-1 truncate">{project.name}</span>
        <RuntimeIndicator status={status} />
      </Link>
      {canReorder && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${project.name}`}
          title="Drag to reorder"
          className="absolute top-0 left-0 flex size-9 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring active:cursor-grabbing pointer-coarse:opacity-100"
        >
          <GripVertical className="size-4" />
        </button>
      )}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`Actions for ${project.name}`}
            className={cn(
              "absolute top-1.5 right-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
              menuOpen && "opacity-100"
            )}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-52">
          <DropdownMenuItem asChild>
            <Link href={`/projects/${project.id}`} onClick={onNavigate}>
              <FolderOpen /> Open Project
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onEdit(project.id)}>
            <Pencil /> Edit Project
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={
              !reliable ||
              !project.serviceCount ||
              lifecycle.isPending ||
              summary?.running === summary?.total
            }
            onSelect={() => lifecycle.mutate("start")}
          >
            <Play /> Start All Services
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={
              !reliable ||
              !project.serviceCount ||
              lifecycle.isPending ||
              !summary ||
              summary.running +
                summary.preparing +
                summary.starting +
                summary.stopping ===
                0
            }
            onSelect={() => lifecycle.mutate("stop")}
          >
            <Square /> Stop All Services
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <RemoveProjectDialog
            project={project}
            redirect={selected}
            onRemoved={onNavigate}
          >
            <DropdownMenuItem
              variant="destructive"
              onSelect={(event) => event.preventDefault()}
            >
              <Trash2 /> Remove Project
            </DropdownMenuItem>
          </RemoveProjectDialog>
        </DropdownMenuContent>
      </DropdownMenu>
      {lifecycle.isPending && (
        <LoaderCircle
          aria-label={`Updating ${project.name} services`}
          className="absolute top-3 right-9 size-3 animate-spin"
        />
      )}
      {operationMessage && (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {operationMessage}
        </p>
      )}
    </li>
  )
}

export function ProjectsContextualSidebar({
  mode,
  onCollapse,
  onNavigate,
  onManageProject,
}: {
  mode: "desktop" | "drawer"
  onCollapse(): void
  onNavigate?(): void
  onManageProject(
    open: (restoreFocus?: () => void) => void,
    trigger: HTMLButtonElement
  ): void
}) {
  const { openCreateProject, openAddExistingProject, openEditProject } =
    useProjectManagementDialogs()
  const pathname = usePathname()
  const selectedId = projectIdFromPathname(pathname)
  const searchRef = useRef<HTMLInputElement>(null)
  const [searchVisible, setSearchVisible] = useState(false)
  const [search, setSearch] = useState("")
  const projects = useQuery({
    queryKey: projectKeys.all,
    queryFn: ({ signal }) => fetchProjects(signal),
    retry: 1,
    staleTime: 5_000,
  })
  const daemon = useQuery({
    queryKey: ["daemon", "status"],
    queryFn: ({ signal }) => fetchDaemonStatus(signal),
    retry: 1,
  })
  const { preferences } = usePreferences()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: projectKeyboardCoordinates })
  )
  const ordered = useMemo(
    () =>
      orderSidebarProjects(
        projects.data ?? [],
        preferences.projectSidebarOrder
      ),
    [projects.data, preferences.projectSidebarOrder]
  )
  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    if (!needle) return ordered
    return ordered.filter((project) =>
      `${project.name} ${project.description ?? ""} ${project.rootPath}`
        .toLocaleLowerCase()
        .includes(needle)
    )
  }, [ordered, search])
  const disconnected =
    projects.error instanceof ProjectApiError &&
    ["DAEMON_UNAVAILABLE", "DAEMON_NOT_CONFIGURED"].includes(
      projects.error.code
    )

  const revealSearch = () => {
    setSearchVisible(true)
    requestAnimationFrame(() => searchRef.current?.focus())
  }

  return (
    <aside
      aria-label="Projects navigation"
      data-projects-contextual-sidebar
      data-sidebar-mode={mode}
      className="flex h-full min-h-0 min-w-0 flex-col bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-13 shrink-0 items-center gap-2 border-b px-2">
        <span className="min-w-0 flex-1 truncate px-1 text-sm font-semibold">
          Local Station
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Search projects"
              onClick={revealSearch}
            >
              <Search />
            </Button>
          </TooltipTrigger>
          <TooltipContent sideOffset={5}>Search projects</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={
                mode === "desktop"
                  ? "Collapse projects sidebar"
                  : "Close projects navigation"
              }
              onClick={onCollapse}
            >
              {mode === "desktop" ? <PanelLeftClose /> : <X />}
            </Button>
          </TooltipTrigger>
          <TooltipContent sideOffset={5}>
            {mode === "desktop" ? "Collapse sidebar" : "Close navigation"}
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="grid shrink-0 gap-2 border-b p-2">
        {searchVisible && (
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return
                if (search) setSearch("")
                else setSearchVisible(false)
              }}
              aria-label="Search registered projects"
              placeholder="Search projects"
              className="h-8 pr-8 pl-8 text-sm"
            />
            {!!search && (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="Clear project search"
                className="absolute top-1 right-1"
                onClick={() => {
                  setSearch("")
                  searchRef.current?.focus()
                }}
              >
                <X />
              </Button>
            )}
          </div>
        )}
        <button
          type="button"
          className={projectRowClass}
          onClick={(event) =>
            onManageProject(openCreateProject, event.currentTarget)
          }
        >
          <Plus aria-hidden="true" className="size-4 shrink-0" /> Create Project
        </button>
        <button
          type="button"
          className={projectRowClass}
          onClick={(event) =>
            onManageProject(openAddExistingProject, event.currentTarget)
          }
        >
          <FolderPlus aria-hidden="true" className="size-4 shrink-0" /> Add
          Project
        </button>
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto p-2"
        data-project-sidebar-scroll
      >
        {projects.isPending ? (
          <div aria-label="Loading projects" className="grid gap-1.5">
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                className="h-9 animate-pulse rounded-md bg-muted motion-reduce:animate-none"
              />
            ))}
          </div>
        ) : projects.isError ? (
          <div className="grid justify-items-start gap-2 p-2 text-xs text-muted-foreground">
            <p>
              {disconnected
                ? "The daemon is unavailable."
                : "Projects could not be loaded."}
            </p>
            <Button
              size="xs"
              variant="outline"
              onClick={() => projects.refetch()}
            >
              <RotateCw /> Retry
            </Button>
          </div>
        ) : !projects.data?.length ? (
          <p className="p-2 text-xs text-muted-foreground">
            No registered projects yet.
          </p>
        ) : !filtered.length ? (
          <div className="grid justify-items-start gap-2 p-2 text-xs text-muted-foreground">
            <p>No projects match this search.</p>
            <Button size="xs" variant="ghost" onClick={() => setSearch("")}>
              Clear search
            </Button>
          </div>
        ) : (
          <nav aria-label="Registered projects">
            <DndContext
              sensors={sensors}
              collisionDetection={projectCollision}
              onDragEnd={({ active, collisions }) => {
                const hit = collisions?.[0]
                if (!hit) return
                const order = moveSidebarProject(
                  ordered,
                  filtered,
                  String(active.id),
                  String(hit.id),
                  Boolean(hit.data?.after)
                )
                if (order) setPreference("projectSidebarOrder", order)
              }}
            >
              <ul className="grid grid-cols-1 gap-0.5">
                {filtered.map((project) => (
                  <ProjectRow
                    key={project.id}
                    project={project}
                    canReorder={filtered.length > 1}
                    selected={project.id === selectedId}
                    daemonState={daemon.data?.state}
                    onNavigate={onNavigate}
                    onEdit={openEditProject}
                  />
                ))}
              </ul>
              <ProjectDragPreview projects={filtered} />
            </DndContext>
          </nav>
        )}
      </div>
    </aside>
  )
}
