"use client"
import { useId } from "react"
import { SearchSelector } from "@/components/services/command-selector"
export function BranchChoice({
  local,
  current,
  value,
  onChange,
  disabled,
  name = "Local branch",
  placeholder = "Keep current branch",
}: {
  local?: string[]
  current: string | null
  value: string
  onChange: (branch: string) => void
  disabled?: boolean
  name?: string
  placeholder?: string
}) {
  const id = useId()
  return (
    <div className="grid min-w-0 gap-1">
      <SearchSelector
        id={id}
        name={name}
        label={
          value
            ? local?.includes(value)
              ? value
              : "Missing · " + value
            : placeholder
        }
        disabled={disabled || (!local?.length && !value)}
        selected={value}
        onSelect={onChange}
        options={[
          { value: "", label: placeholder, group: "Default" },
          ...(local ?? []).map((b) => ({
            value: b,
            label: b,
            group: "Local branches",
            detail: b === current ? "Checked out" : undefined,
          })),
        ]}
      />
      <span className="text-xs break-all text-muted-foreground">
        {!local
          ? "Git information unavailable"
          : !local.length
            ? "No local branches"
            : current
              ? "Checked out · " + current
              : "Detached HEAD"}
      </span>
    </div>
  )
}
