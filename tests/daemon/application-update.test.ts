import assert from "node:assert/strict"
import test from "node:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readReleaseNotes } from "../../lib/release-notes"

import { GET as notes } from "../../app/api/release-notes/route"
import { installedRelease, publishedNotes, releaseHistoryUrl } from "../../lib/application-update"
import { GET } from "../../app/api/application-update/route"
import { findApplicationUpdate, releaseFeedUrl } from "../../lib/application-update"

const releases = "https://github.com/razi-vayalkara/local-station/releases"
const asset = {
  name: "LocalStation-Setup-x64.exe",
  state: "uploaded",
  browser_download_url: `${releases}/download/v0.1.10/LocalStation-Setup-x64.exe`,
}
const release = { tag_name: "v0.1.10", draft: false, prerelease: false, assets: [asset] }

test("the update check compares Windows release versions numerically", () => {
  const update = {
    version: "0.1.10",
    downloadUrl: asset.browser_download_url,
    releaseUrl: `${releases}/tag/v0.1.10`,
  }
  assert.deepEqual(findApplicationUpdate(release, "0.1.9"), { currentVersion: "0.1.9", ...update })
  assert.deepEqual(findApplicationUpdate(release, "0.1.10-rc.1"), { currentVersion: "0.1.10-rc.1", ...update })
  assert.equal(findApplicationUpdate(release, "0.1.10"), null)
  assert.equal(findApplicationUpdate(release, "0.2.0"), null)
})

test("the update check requires a published stable release with its official Windows installer", () => {
  for (const payload of [
    { ...release, draft: true },
    { ...release, prerelease: true },
    { ...release, tag_name: "v0.2.0-rc.1" },
    { ...release, assets: [] },
    { ...release, assets: [{ ...asset, state: "new" }] },
    { ...release, assets: [{ ...asset, browser_download_url: "https://example.com/setup.exe" }] },
  ]) {
    assert.equal(findApplicationUpdate(payload, "0.1.9"), null)
  }
})

test("the route returns a recoverable error if the stable feed is offline or malformed", async (context) => {
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json({}))
  assert.equal((await GET()).status, 503)
  assert.equal(fetchMock.mock.calls[0].arguments[0], releaseFeedUrl)

  fetchMock.mock.mockImplementation(async () => { throw new Error("Offline") })
  const response = await GET()
  assert.equal(response.status, 503)
  assert.equal(response.headers.get("Cache-Control"), "no-store")
})

test("only verified forward transitions announce the actual installed build", () => {
  for (const prior of [undefined, "", "unknown", "0.1.6", "1.0.0"]) {
    assert.deepEqual(installedRelease("0.1.5", "0.1.6", prior), { version: "0.1.6", upgraded: false })
  }
  assert.deepEqual(installedRelease("0.1.5", undefined, "0.1.4"), {version:"0.1.5",upgraded:false})
  assert.deepEqual(installedRelease("0.1.5", "0.1.6", "0.1.5"), {version:"0.1.6",upgraded:true})
  assert.deepEqual(installedRelease("0.1.5", "0.1.6", "0.1.6-rc.1"), {version:"0.1.6",upgraded:true})
})

test("history ignores drafts, unsafe tags, asset URLs and alternate hosts", async (context) => {
  const published = { ...release, published_at: "2026-12-27T00:00:00Z", body: "<img src=x> example", html_url: "https://example.com" }
  const records = [published, {...published, draft:true, tag_name:"v1.0.0"}, {...published,tag_name:"v../other"}, {...published,tag_name:"v0.1.9", body:null}]
  assert.deepEqual(publishedNotes(records).map(n=>n.version), ["0.1.10","0.1.9"])
  const feed = context.mock.method(globalThis, "fetch", async () => Response.json(records))
  const request = new Request("http://localhost/api/release-notes?history=1&url=https://example.com")
  const result = await (await notes(request)).json()
  assert.deepEqual(result.releases[0], {version:"0.1.10",notes:published.body,published:published.published_at})
  assert.equal(feed.mock.calls[0].arguments[0], releaseHistoryUrl+"?per_page=100")
  assert.equal(feed.mock.calls[0].arguments[1]?.redirect, "error")
  feed.mock.mockImplementation(async () => {throw new Error("offline")})
  assert.deepEqual(await (await notes(request)).json(), {offline:true,releases:[]})
})

test("discovers only eligible Markdown files in descending version order", async (context) => {
  const dir = await mkdtemp(join(tmpdir(), "local-station-notes-"))
  context.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, "0.1.7.md"))
  for (const [file, text] of Object.entries({
    "0.1.11.md": "Future",
    "0.1.10.md": "## Features\r\n\r\n- Current",
    "0.1.10-rc.1.md": "Candidate",
    "0.1.9.md": "Older",
    "0.1.8.md": "  ",
    "0.1.6.txt": "Wrong extension",
    "README.md": "Other",
    "v0.1.4.md": "Invalid",
  })) await writeFile(join(dir, file), text)

  const notes = await readReleaseNotes(dir, "0.1.10")
  assert.deepEqual(Object.keys(notes), ["0.1.10", "0.1.10-rc.1", "0.1.9"])
  assert.equal(notes["0.1.10"], "## Features\n\n- Current")
  assert.deepEqual(await readReleaseNotes(join(dir, "missing"), "0.1.10"), {})
})

test("bundled release notes work offline without changing the installation receipt", async (context) => {
  const feed = context.mock.method(globalThis, "fetch", async () => { throw new Error("offline") })
  const url = "http://localhost/api/release-notes"
  const receipt = await (await notes(new Request(url))).json()
  const { bundled, ...current } = await (await notes(new Request(url + "?bundled=1"))).json()
  assert.deepEqual(current, receipt)
  assert.match(bundled["0.1.6"], /Choose Full Stack/)
  assert.match(bundled["0.1.5"], /Review discovered services/)
  assert.equal(feed.mock.calls.length, 0)
})
