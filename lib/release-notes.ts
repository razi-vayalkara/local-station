import { compareWindowsReleaseVersions } from "../scripts/windows-release-version.mjs"

export function parseReleaseNotes(markdown: string, installed: string) {
  const notes: Record<string, string> = {}
  const sections = markdown.replace(/\r\n?/g, "\n").split(/^##[ \t]+/m)
  for (const section of sections.slice(1)) {
    const [heading, ...lines] = section.split("\n")
    const version = heading.trim().match(/^v(\S+)$/)?.[1]
    const body = lines.join("\n").trim()
    if (!version || !body) continue
    try {
      if (compareWindowsReleaseVersions(version, installed) <= 0)
        notes[version] ??= body
    } catch {
      // Skip unsupported headings without losing other versions.
    }
  }
  return notes
}
