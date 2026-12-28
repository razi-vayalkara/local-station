import { SettingsDialog } from "@/components/settings/settings-panel"

export const metadata = { title: "Settings" }

export default function SettingsPage() {
  return (
    <div className="grid w-full min-w-0 gap-6">
      <SettingsDialog standalone />
    </div>
  )
}
