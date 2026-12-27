"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { LoaderCircle } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { setPreference, usePreferences } from "@/lib/preferences"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
  projectKeys,
  ProjectApiError,
  removeProject,
} from "@/lib/projects/browser-client"
import type { ProjectSummary } from "@/lib/contracts/projects"

export function RemoveProjectDialog({
  project,
  children,
  redirect = false,
  onRemoved,
  open: controlledOpen,
  onOpenChange,
  restoreFocus,
}: {
  project: ProjectSummary
  children?: React.ReactNode
  redirect?: boolean
  onRemoved?: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  restoreFocus?: () => void
}) {
  const [keyword, setKeyword] = useState("")
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = onOpenChange ?? setInternalOpen
  const [error, setError] = useState("")
  const { preferences } = usePreferences()
  const client = useQueryClient()
  const router = useRouter()
  const mutation = useMutation({
    mutationFn: () =>
      removeProject(project.id, {
        keyword,
        serviceCount: project.serviceCount,
        rootPath: project.rootPath,
      }),
    onSuccess: async () => {
      setPreference(
        "recentProjects",
        preferences.recentProjects.filter((entry) => entry.id !== project.id)
      )
      await client.invalidateQueries({ queryKey: projectKeys.all })
      setKeyword("")
      setOpen(false)
      onRemoved?.()
      if (redirect) router.push("/projects")
    },
    onError: (cause) =>
      setError(
        cause instanceof ProjectApiError
          ? cause.message
          : "The registration could not be removed."
      ),
  })
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!mutation.isPending) {
          setKeyword("")
          setError("")
          setOpen(next)
        }
      }}
    >
      {children && <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>}
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto break-words"
        onCloseAutoFocus={(event) => {
          if (!restoreFocus) return
          event.preventDefault()
          restoreFocus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {project.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Local Station will stop managed services and remove this
            registration, {project.serviceCount} service{" "}
            {project.serviceCount === 1 ? "configuration" : "configurations"},
            saved variables, run profiles and branch preferences. This cannot be
            undone. Source files, Git repositories, dependencies and environment
            files stay on disk.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {project.rootPath}
        </p>
        <label className="grid gap-2 text-sm">
          Type REMOVE to confirm
          <Input
            id="remove-keyword"
            autoComplete="off"
            disabled={mutation.isPending}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="outline" disabled={mutation.isPending}>
              Cancel
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="destructive"
              disabled={mutation.isPending || keyword !== "REMOVE"}
              onClick={(event) => {
                event.preventDefault()
                mutation.mutate()
              }}
            >
              {mutation.isPending && <LoaderCircle className="animate-spin" />}
              Remove Project
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
