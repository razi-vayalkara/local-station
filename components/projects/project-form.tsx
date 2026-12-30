"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { LoaderCircle } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useState, useRef } from "react"
import { usePreferences } from "@/lib/preferences"
import {
  RepositorySetup,
  FolderPreview,
  useProjectSetup,
} from "./repository-setup"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  createProject,
  importWorkspace,
  projectKeys,
  ProjectApiError,
  updateProject,
  validateDirectory,
} from "@/lib/projects/browser-client"
import { ProjectIconPicker } from "./project-icon"
import { defaultProjectAppearance, type ProjectAppearance, type ProjectDetails } from "@/lib/contracts/projects"
import { FolderBrowse } from "./folder-browse"
import { selection, errors } from "@/lib/projects/workspace-draft"
import {
  Summary,
  WorkspaceReview,
  useWorkspaceReview,
} from "./workspace-review"
import { workspaceImportSchema } from "@/lib/contracts/workspace-import"
import { Textarea } from "@/components/ui/textarea"

export function ProjectForm({
  project,
  onComplete,
  onCancel,
  onDirtyChange,
  onPendingChange,
  focusDirectory = false,
}: {
  project?: ProjectDetails
  onComplete?: (project: ProjectDetails) => void
  onCancel?: () => void
  onDirtyChange?: (dirty: boolean) => void
  onPendingChange?: (pending: boolean) => void
  focusDirectory?: boolean
}) {
  const router = useRouter()
  const client = useQueryClient()
  const [name, setName] = useState(project?.name ?? "")
  const [nameEdited, setNameEdited] = useState(Boolean(project))
  const [rootPath, setRootPath] = useState(project?.rootPath ?? "")
  const [description, setDescription] = useState(project?.description ?? "")
  const [error, setError] = useState("")
  const moving = !!project && rootPath.trim() !== project.rootPath
  const provisioning = !project && !focusDirectory
  const { preferences } = usePreferences()
  const initialAppearance = project?.appearance ?? defaultProjectAppearance
  const [appearance, setAppearance] = useState(initialAppearance)
  const appearanceChanged =
    appearance.icon !== initialAppearance.icon ||
    appearance.color !== initialAppearance.color
  const setup = useProjectSetup(name, description, preferences.projectBasePath)
  const wizard = (!project && focusDirectory) || moving
  const [second, setSecond] = useState(false)
  const pending = useRef(false)
  const workspace = useWorkspaceReview(
    wizard ? rootPath.trim() : "",
    moving ? project.id : undefined
  )
  const draft = workspace.draft
  const canRegisterManually = workspace.failed && !project
  const [manual, setManual] = useState(false)
  const selected = draft?.rows.filter((r) => r.selected) ?? []
  const invalid =
    draft && selected.filter((r) => Object.keys(errors(draft, r)).length)
  const dirty =
    appearanceChanged ||
    (provisioning && setup.dirty) ||
    name !== (project?.name ?? "") ||
    rootPath !== (project?.rootPath ?? "") ||
    description !== (project?.description ?? "")
  const mutation = useMutation({
    mutationFn: async () => {
      if (provisioning) {
        if (!setup.result.success) throw new Error("Invalid project")
        return createProject({ ...setup.result.data, appearance })
      }
      const input: {
        appearance?: ProjectAppearance
        name: string
        description: string | null
        rootPath?: string
      } = { name: name.trim(), description: description.trim() || null }
      if (!project || appearanceChanged) input.appearance = appearance
      if (draft && wizard) {
        const parsed = workspaceImportSchema.safeParse({
          ...selection(draft),
          project: { ...input, rootPath: draft.preview.rootPath },
        })
        if (!parsed.success)
          throw new ProjectApiError(
            "INVALID_REQUEST",
            "Check for duplicate names, invalid folders, commands or ports."
          )
        return importWorkspace(parsed.data)
      }
      if (!project || rootPath.trim() !== project.rootPath)
        input.rootPath = (await validateDirectory(rootPath)).displayPath
      return project
        ? updateProject(project.id, input)
        : createProject({ ...input, rootPath: input.rootPath! })
    },
    onSuccess: async (stored) => {
      await client.invalidateQueries({ queryKey: projectKeys.all })
      await client.invalidateQueries({
        queryKey: projectKeys.detail(stored.id),
      })
      if (onComplete) onComplete(stored)
      else if (!project) router.push(`/projects/${stored.id}`)
    },
    onSettled: () => {
      pending.current = false
    },
    onError: (cause) =>
      setError(
        cause instanceof ProjectApiError
          ? cause.message
          : "The project could not be saved."
      ),
  })
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange])
  useEffect(
    () => onPendingChange?.(mutation.isPending),
    [mutation.isPending, onPendingChange]
  )
  const disabled =
    !name.trim() ||
    (provisioning ? !setup.result.success : !rootPath.trim()) ||
    mutation.isPending ||
    (wizard &&
      (!(draft || (canRegisterManually && manual)) ||
        (second && (!!invalid?.length || (moving && !draft?.confirmed)))))
  function changePath(value: string) {
    setManual(false)
    setRootPath(value)
    workspace.rescan()
    setError("")
  }
  function goBack() {
    setSecond(false)
    setError("")
  }
  function selectRoot(selected: string) {
    changePath(selected)
    if (!nameEdited)
      setName(selected.split(/[\\/]/).filter(Boolean).at(-1) ?? "")
  }
  return (
    <>
      <form
        className="flex min-h-0 min-w-0 flex-col gap-3"
        data-configuring={second || undefined}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (disabled || pending.current) return
          if (wizard && !second && draft) {
            setSecond(true)
            setError("")
            return
          }
          pending.current = true
          setError("")
          mutation.mutate()
        }}
      >
        <fieldset
          disabled={mutation.isPending}
          className="grid min-h-0 min-w-0 gap-3 overflow-y-auto p-1 md:data-[step=services]:grid-rows-[minmax(0,1fr)] md:data-[step=services]:overflow-visible"
          data-step={second ? "services" : "details"}
        >
          {second && draft ? (
            <WorkspaceReview draft={draft} change={workspace.change} />
          ) : (
            <div
              className={
                provisioning
                  ? "grid min-w-0 gap-5 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
                  : "grid min-w-0 gap-3"
              }
            >
              <div className="grid min-w-0 content-start gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="project-name" className="text-sm font-medium">
                    Project name
                  </Label>
                  <div className="flex items-center gap-2">
                    <ProjectIconPicker value={appearance} onChange={setAppearance} />
                  <Input
                    id="project-name"
                    value={name}
                    maxLength={120}
                    onChange={(event) => {
                      setName(event.target.value)
                      setNameEdited(true)
                    }}
                    required
                  />
                  </div>
                </div>
                {!provisioning && (
                  <div className="grid gap-2">
                    <Label
                      htmlFor="project-path"
                      className="text-sm font-medium"
                    >
                      Project directory
                    </Label>
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                      <Input
                        id="project-path"
                        autoFocus={focusDirectory}
                        value={rootPath}
                        onChange={(event) => changePath(event.target.value)}
                        required
                        className="font-mono"
                        placeholder="C:\\work\\project"
                      />
                      <FolderBrowse
                        value={rootPath}
                        onSelect={selectRoot}
                        disabled={mutation.isPending}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Enter an existing absolute local Windows directory.
                    </p>
                  </div>
                )}
                <div className="grid gap-2">
                  <Label
                    htmlFor="project-description"
                    className="text-sm font-medium"
                  >
                    Description{" "}
                    <span className="font-normal text-muted-foreground">
                      (optional)
                    </span>
                  </Label>
                  <Textarea
                    id="project-description"
                    value={description}
                    maxLength={2000}
                    onChange={(event) => setDescription(event.target.value)}
                    className="max-h-32 min-h-16"
                  />
                </div>
                {provisioning && <RepositorySetup setup={setup} />}
              </div>
              {provisioning && <FolderPreview setup={setup} appearance={appearance} />}
              {wizard && <Summary state={workspace} />}
              {canRegisterManually && (
                <Label className="flex items-center gap-2">
                  <Checkbox
                    checked={manual}
                    onCheckedChange={(v) => setManual(v === true)}
                  />
                  Register the directory without services
                </Label>
              )}
              {wizard && rootPath && !workspace.valid && (
                <p role="alert" className="text-destructive">
                  Enter an absolute Windows path.
                </p>
              )}
            </div>
          )}
        </fieldset>
        {second && !!invalid?.length && (
          <p
            className="shrink-0 truncate text-xs text-destructive"
            role="alert"
          >
            Check {invalid[0].config.name || "unnamed service"}
            {invalid.length > 1
              ? " and " + (invalid.length - 1) + " more"
              : ""}{" "}
            before saving.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t pt-3">
          {second && (
            <span className="mr-auto text-xs text-muted-foreground">
              {selected.length} {moving ? "new " : ""}
              {selected.length === 1 ? "service" : "services"} selected
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending}
            onClick={() =>
              second
                ? goBack()
                : onCancel
                  ? onCancel()
                  : router.push(
                      project ? `/projects/${project.id}` : "/projects"
                    )
            }
          >
            {second ? "Back" : "Cancel"}
          </Button>
          <Button type="submit" disabled={disabled}>
            {mutation.isPending && <LoaderCircle className="animate-spin" />}
            {wizard && !second && !(canRegisterManually && manual)
              ? "Continue"
              : project
                ? "Save changes"
                : focusDirectory
                  ? "Add Project"
                  : "Create Project"}
          </Button>
        </div>
      </form>
    </>
  )
}
