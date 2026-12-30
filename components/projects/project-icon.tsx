"use client"

import { useState } from "react"
import { Popover } from "radix-ui"
import {
  FolderOpen,
  CodeXml,
  Terminal,
  Rocket,
  Globe,
  Database,
  Server,
  Layers,
  Box,
  GitBranch,
  Cloud,
  Smartphone,
  Monitor,
  Palette,
  ShoppingBag,
  Briefcase,
  BookOpen,
  FlaskConical,
  Bot,
  Zap,
  Star,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  defaultProjectAppearance,
  projectColors,
  projectIcons,
  type ProjectSummary,
  type ProjectAppearance,
} from "@/lib/contracts/projects"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { projectKeys, updateProject } from "@/lib/projects/browser-client"
import { cn } from "@/lib/utils"

const icons: Record<ProjectAppearance["icon"], LucideIcon> = {
  "folder-open": FolderOpen,
  "code-xml": CodeXml,
  terminal: Terminal,
  rocket: Rocket,
  globe: Globe,
  database: Database,
  server: Server,
  layers: Layers,
  box: Box,
  "git-branch": GitBranch,
  cloud: Cloud,
  smartphone: Smartphone,
  monitor: Monitor,
  palette: Palette,
  "shopping-bag": ShoppingBag,
  briefcase: Briefcase,
  "book-open": BookOpen,
  "flask-conical": FlaskConical,
  bot: Bot,
  zap: Zap,
  star: Star,
}
const colors = {
  gray: "text-muted-foreground",
  red: "text-red-600 dark:text-red-400",
  orange: "text-orange-600 dark:text-orange-400",
  green: "text-emerald-600 dark:text-emerald-400",
  blue: "text-blue-600 dark:text-blue-400",
  purple: "text-violet-600 dark:text-violet-400",
  pink: "text-pink-600 dark:text-pink-400",
}

export function ProjectIcon({
  value = defaultProjectAppearance,
  className,
}: {
  value?: ProjectAppearance
  className?: string
}) {
  const Icon = icons[value.icon]
  return (
    <Icon
      aria-hidden="true"
      data-project-icon={value.icon}
      data-icon-color={value.color}
      className={cn("size-4 shrink-0", colors[value.color], className)}
    />
  )
}

type PickerProps = {
  value: ProjectAppearance
  onChange: (value: ProjectAppearance) => void
}

function Choices({ value, onChange }: PickerProps) {
  return (
    <div className="grid gap-2">
      <span className="text-xs font-medium text-muted-foreground">
        Icon color
      </span>
      <div className="grid grid-cols-7 gap-1">
        {projectColors.map((color) => (
          <Button
            type="button"
            key={color}
            variant="ghost"
            size="icon"
            className={cn("h-9 w-full", colors[color])}
            aria-label={color}
            title={color}
            aria-pressed={value.color === color}
            onClick={() => onChange({ ...value, color })}
          >
            <span
              className={cn(
                "size-5 rounded-full bg-current",
                colors[color],
                value.color === color &&
                  "outline-2 outline-offset-2 outline-current"
              )}
            />
          </Button>
        ))}
      </div>
      <span className="mt-1 text-xs font-medium text-muted-foreground">
        Project icon
      </span>
      <div className="grid grid-cols-7 gap-1">
        {projectIcons.map((icon) => {
          const Icon = icons[icon]
          const label = icon.replaceAll("-", " ")
          return (
            <Button
              type="button"
              key={icon}
              size="icon"
              variant="ghost"
              title={label}
              aria-label={label}
              aria-pressed={value.icon === icon}
              onClick={() => onChange({ ...value, icon })}
              className={cn(
                "h-9 w-full",
                value.icon === icon &&
                  cn(
                    "bg-current/10 ring-1 ring-current ring-inset",
                    colors[value.color]
                  )
              )}
            >
              <Icon className="size-[18px]" />
            </Button>
          )
        })}
      </div>
    </div>
  )
}

function Reset({ onChange }: Pick<PickerProps, "onChange">) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="mr-auto"
      onClick={() => onChange(defaultProjectAppearance)}
    >
      Use default
    </Button>
  )
}

export function ProjectIconPicker(props: PickerProps) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label="Choose project icon and color"
          title="Choose project icon and color"
        >
          <ProjectIcon value={props.value} className="size-[18px]" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={10}
          aria-label="Project appearance"
          className="z-60 max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1.25rem)] overflow-y-auto rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <Choices {...props} />
          <div className="mt-3 flex items-center border-t pt-3">
            <Reset onChange={props.onChange} />
            <Popover.Close asChild>
              <Button type="button" size="sm">
                Done
              </Button>
            </Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function ProjectIconDialog({
  project,
  onClose,
}: {
  project: ProjectSummary
  onClose: () => void
}) {
  const client = useQueryClient()
  const [value, setValue] = useState(
    project.appearance ?? defaultProjectAppearance
  )
  const save = useMutation({
    mutationFn: () => updateProject(project.id, { appearance: value }),
    onSuccess: async (stored) => {
      client.setQueryData(projectKeys.detail(stored.id), stored)
      await client.invalidateQueries({ queryKey: projectKeys.all })
      onClose()
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose()
      }}
    >
      <DialogContent aria-describedby={undefined} className="sm:max-w-[350px]">
        <DialogTitle className="flex items-center gap-2 pr-7">
          <ProjectIcon value={value} className="size-5" />
          <span className="truncate">{project.name}</span>
        </DialogTitle>
        <div className="min-h-0 overflow-y-auto p-1">
          <fieldset disabled={save.isPending}>
            <Choices value={value} onChange={setValue} />
          </fieldset>
          {save.isError && (
            <p role="alert" className="text-destructive">
              Could not save this icon. Try again.
            </p>
          )}
        </div>
        <fieldset
          disabled={save.isPending}
          className="flex flex-wrap items-center gap-2 border-t pt-3"
        >
          <Reset onChange={setValue} />
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </fieldset>
      </DialogContent>
    </Dialog>
  )
}
