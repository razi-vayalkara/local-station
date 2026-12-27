import { z } from "zod"
import packageMetadata from "../package.json" with { type: "json" }

import {
  windowsReleaseVersion,
  compareWindowsReleaseVersions,
} from "../scripts/windows-release-version.mjs"

const repository = "razi-vayalkara/local-station"
export const releasesUrl = `https://github.com/${repository}/releases`
const installerName = "LocalStation-Setup-x64.exe"

export const releaseHistoryUrl = `https://api.github.com/repos/${repository}/releases`
export const releaseFeedUrl = `${releaseHistoryUrl}/latest`

export function installedRelease(
  build: string,
  installed?: string,
  previous?: string
) {
  let version = build
  try {
    if (installed) version = windowsReleaseVersion(installed).version
    if (
      installed &&
      previous &&
      compareWindowsReleaseVersions(version, previous) > 0
    )
      return { version, upgraded: true }
  } catch {
    // Unknown or malformed transitions cannot establish an upgrade.
  }
  return { version, upgraded: false }
}

export function runningRelease() {
  return installedRelease(
    packageMetadata.version,
    process.env.DEVSTATION_INSTALLED_VERSION,
    process.env.DEVSTATION_UPGRADED_FROM
  )
}

export type ReleaseNote = { version: string; notes: string; published: string }

export function publishedNotes(payload: unknown): ReleaseNote[] {
  const notes = new Map<string, ReleaseNote>()
  for (const item of z.array(z.unknown()).max(100).parse(payload)) {
    const release = z
      .object({
        tag_name: z.string().startsWith("v").max(33),
        draft: z.literal(false),
        prerelease: z.boolean(),
        published_at: z.iso.datetime(),
        body: z.string().nullable(),
      })
      .safeParse(item)
    if (!release.success) continue
    const { tag_name, prerelease, body, published_at } = release.data
    try {
      const version = windowsReleaseVersion(tag_name.slice(1))
      if (version.prerelease !== prerelease) continue
      notes.set(version.version, {
        version: version.version,
        notes: body?.trim().slice(0, 65536) ?? "",
        published: published_at,
      })
    } catch {
      // Ignore unsupported tags without losing valid releases.
    }
  }
  return [...notes.values()].sort((a, b) =>
    compareWindowsReleaseVersions(b.version, a.version)
  )
}

const releaseSchema = z.object({
  tag_name: z.string().startsWith("v"),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(
    z.object({
      name: z.string(),
      state: z.string(),
      browser_download_url: z.string(),
    })
  ),
})

export type ApplicationUpdate = {
  currentVersion: string
  version: string
  downloadUrl: string
  releaseUrl: string
}

export function findApplicationUpdate(
  payload: unknown,
  currentVersion: string
): ApplicationUpdate | null {
  const release = releaseSchema.parse(payload)
  if (release.draft || release.prerelease) return null

  const version = release.tag_name.slice(1)
  if (
    windowsReleaseVersion(version).prerelease ||
    compareWindowsReleaseVersions(version, currentVersion) <= 0
  ) {
    return null
  }

  const downloadUrl = `${releasesUrl}/download/${release.tag_name}/${installerName}`
  const hasInstaller = release.assets.some(
    (asset) =>
      asset.name === installerName &&
      asset.state === "uploaded" &&
      asset.browser_download_url === downloadUrl
  )
  if (!hasInstaller) return null

  return {
    currentVersion,
    version,
    downloadUrl,
    releaseUrl: `${releasesUrl}/tag/${release.tag_name}`,
  }
}
