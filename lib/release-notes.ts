import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { compareWindowsReleaseVersions } from "../scripts/windows-release-version.mjs"

export async function releaseNoteVersions(directory: string, installed: string) {
  const versions: string[] = []
  for (const file of await readdir(directory, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".md")) continue
    const version = file.name.slice(0, -3)
    try {
      if (compareWindowsReleaseVersions(version, installed) <= 0)
        versions.push(version)
    } catch {
      // Ignore non-version files such as README.md.
    }
  }
  return versions.sort((a, b) => compareWindowsReleaseVersions(b, a))
}

export async function readReleaseNotes(directory: string, installed: string) {
  const notes: Record<string, string> = {}
  const versions = await releaseNoteVersions(directory, installed).catch(() => [])
  for (const version of versions) {
    const text = await readFile(join(directory, version + ".md"), "utf8")
      .catch(() => "")
    const body = text.replace(/\r\n?/g, "\n").trim()
    if (body) notes[version] = body
  }
  return notes
}
