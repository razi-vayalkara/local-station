"use client"
import { useId } from "react"
import { SearchSelector } from "@/components/services/command-selector"
export function BranchChoice({
  children,
  local,
  remote,
  preferred,
  status,
  current,
  value,
  onChange,
  disabled,
  name = "Local branch",
  placeholder = "Keep current branch",
}: {
  children?: React.ReactNode
  local?: string[]
  remote?: string[]
  preferred?: string | null
  status?: string
  current: string | null
  value: string
  onChange: (branch: string) => void
  disabled?: boolean
  name?: string
  placeholder?: string
}) {
  const id = useId()
  const missing = !!value && !local?.includes(value)
  let label = value || placeholder
  if (value && value === preferred && value !== current)
    label = missing ? "Missing saved branch" : "Saved preference"
  else if (missing) label = "Missing · " + value
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div
          className={children ? "w-60 max-w-full min-w-0" : "w-full min-w-0"}
        >
          <SearchSelector
            id={id}
            name={name}
            label={label}
            disabled={disabled || (!local?.length && !remote?.length && !value)}
            selected={value}
            onSelect={onChange}
            options={[
              { value: "", label: placeholder, group: "Default" },
              ...(preferred && !local?.includes(preferred)
                ? [{ value: preferred, label: preferred, group: "Missing saved branch", disabled: true }]
                : []),
              ...(local ?? []).map((b) => ({
                value: b,
                label: b,
                group: "Local branches",
                detail: [
                  b === current && "Checked out",
                  b === preferred && "Saved preference",
                ].filter(Boolean).join(" · ") || undefined,
              })),
              ...(remote ?? []).map((b) => ({
                value: "remote:" + b,
                label: b,
                group: "Remote-tracking branches (read-only)",
                disabled: true,
              })),
            ]}
          />
        </div>
        {children}
      </div>
      <span className="text-xs break-all text-muted-foreground">
        {status ?? (!local
          ? "Git information unavailable"
          : !local.length
            ? "No local branches"
            : current
              ? "Checked out · " + current
              : "Detached HEAD")}
      </span>
    </div>
  )
}
