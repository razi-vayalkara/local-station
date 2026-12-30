"use client"

import { Folder, Folders, GitBranch, Plus, Settings2, X } from "lucide-react"
import { useState } from "react"
import { SettingsDialog } from "@/components/settings/settings-panel"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { projectSetupSchema, type ProjectSetup } from "@/lib/contracts/projects"
import type { ProjectAppearance } from "@/lib/contracts/projects"
import { ProjectIcon } from "./project-icon"

type Repository = ProjectSetup["repositories"][number]
const empty: Repository = { folder: "", mode: "fresh", remote: "" }

export function useProjectSetup(
  name: string,
  description: string,
  basePath: string
) {
  const [layout, setLayout] = useState<ProjectSetup["layout"]>("single")
  const [single, setSingle] = useState([empty])
  const [nested, setNested] = useState([
    { ...empty, folder: "web" },
    { ...empty, folder: "api" },
  ])
  const multi = layout === "nested"
  const repositories = multi ? nested : single
  const change = multi ? setNested : setSingle
  const input = {
    name: name.trim(),
    description: description.trim() || null,
    basePath,
    layout,
    repositories,
  }
  return {
    input,
    multi,
    setLayout,
    change,
    dirty: multi || single[0] !== empty,
    result: projectSetupSchema.safeParse(input),
  }
}

type Setup = ReturnType<typeof useProjectSetup>

export function FolderPreview({
  setup,
  appearance,
}: {
  setup: Setup
  appearance: ProjectAppearance
}) {
  const {
    input: { name, basePath, repositories },
    multi,
  } = setup
  return (
    <aside className="min-w-0 space-y-4 rounded-xl bg-muted/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-medium">Folder preview</h3>
        <SettingsDialog initial="Projects">
          <Button
            type="button"
            size="sm"
            variant={basePath ? "ghost" : "outline"}
            aria-label="Project settings"
          >
            <Settings2 />
            {basePath ? "Change path" : "Set base path"}
          </Button>
        </SettingsDialog>
      </div>
      <div className="text-sm wrap-anywhere">
        <div className="mb-2 font-mono text-xs text-muted-foreground">
          {basePath || "Choose a base path in Settings → Projects"}
        </div>
        <div className="flex items-center gap-2 font-medium">
          <ProjectIcon value={appearance} />
          {name || "Project name"}
        </div>
        <div className="mt-2 ml-2 space-y-2 border-l pl-3">
          {repositories.map((repo, index) => (
            <div
              key={index}
              className="flex flex-wrap items-center gap-2 text-xs"
            >
              {multi && (
                <>
                  <Folder className="size-4 shrink-0 text-blue-500" />
                  <span className="min-w-0 flex-1">
                    {repo.folder.replaceAll("/", "\\") || "Folder"}
                  </span>
                </>
              )}
              <Badge variant="outline" className="bg-background">
                {repo.mode === "clone"
                  ? "Clone"
                  : repo.remote
                    ? "Fresh + origin"
                    : "Fresh"}
              </Badge>
            </div>
          ))}
        </div>
      </div>
      <div className="flex gap-2 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
        <GitBranch className="size-4 shrink-0" />
        Fresh creates an empty Git repository. An optional URL sets origin.
        Clone downloads an existing repository.
      </div>
    </aside>
  )
}

export function RepositorySetup({ setup }: { setup: Setup }) {
  return (
    <Tabs
      className="min-w-0 gap-3"
      value={setup.input.layout}
      onValueChange={(value) => {
        if (value === "single" || value === "nested") setup.setLayout(value)
      }}
    >
      <h3 id="repository-layout" className="font-medium">
        Repository layout
      </h3>
      <TabsList
        variant="line"
        aria-labelledby="repository-layout"
        className="w-full border-b [&_svg]:hidden sm:[&_svg]:block"
      >
        <TabsTrigger value="single">
          <Folder />
          Single folder
        </TabsTrigger>
        <TabsTrigger value="nested">
          <Folders />
          Nested folders
        </TabsTrigger>
      </TabsList>
      {(["single", "nested"] as const).map((layout) => (
        <TabsContent key={layout} value={layout} className="min-w-0">
          <RepositoryFields setup={setup} />
        </TabsContent>
      ))}
    </Tabs>
  )
}

function RepositoryFields({ setup }: { setup: Setup }) {
  const {
    input: { name, basePath, repositories },
    multi,
    change,
    result,
  } = setup
  function update(index: number, patch: Partial<Repository>) {
    change(
      repositories.map((repo, i) =>
        i === index ? { ...repo, ...patch } : repo
      )
    )
  }
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{multi ? "Repositories" : "Repository"}</h3>
        {multi && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={repositories.length >= 20}
            onClick={() => change([...repositories, empty])}
          >
            <Plus />
            Add folder
          </Button>
        )}
      </div>
      {repositories.map((repo, i) => (
        <div key={i} className="grid min-w-0 gap-2 border-t pt-3">
          <div className="flex items-center justify-between gap-2">
            {multi ? (
              <Input
                aria-label={"Folder " + (i + 1)}
                className="min-w-0 flex-1"
                placeholder="Folder, e.g. apps/web"
                value={repo.folder}
                maxLength={240}
                onChange={(e) => update(i, { folder: e.target.value })}
              />
            ) : (
              <span className="text-muted-foreground">Project root</span>
            )}
            <Select
              value={repo.mode}
              onValueChange={(mode) => {
                if (mode === "fresh" || mode === "clone") update(i, { mode })
              }}
            >
              <SelectTrigger
                aria-label={"Repository source " + (i + 1)}
                className="w-24"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fresh">Fresh</SelectItem>
                <SelectItem value="clone">Clone</SelectItem>
              </SelectContent>
            </Select>
            {multi && repositories.length > 1 && (
              <Button
                aria-label={"Remove folder " + (i + 1)}
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() =>
                  change(repositories.filter((_, index) => index !== i))
                }
              >
                <X />
              </Button>
            )}
          </div>
          <Input
            aria-label={"Remote URL " + (i + 1)}
            value={repo.remote}
            autoComplete="off"
            spellCheck={false}
            maxLength={2048}
            placeholder={
              repo.mode === "clone"
                ? "HTTPS or SSH URL to clone"
                : "Remote URL (optional)"
            }
            onChange={(e) => update(i, { remote: e.target.value })}
          />
        </div>
      ))}
      {basePath && name && !result.success && (
        <p role="status" className="text-sm text-destructive">
          {result.error.issues[0]?.message}
        </p>
      )}
    </div>
  )
}
