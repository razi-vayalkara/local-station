import {
  publishedNotes,
  releaseHistoryUrl,
  runningRelease,
} from "@/lib/application-update"

export async function GET(request: Request) {
  const current = runningRelease()
  const headers = { "Cache-Control": "no-store" }
  if (!new URL(request.url).searchParams.has("history"))
    return Response.json(current, { headers })

  try {
    const response = await fetch(releaseHistoryUrl + "?per_page=100", {
      headers: { Accept: "application/vnd.github+json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 300 },
    })
    if (!response.ok) throw new Error("Release history unavailable")
    const releases = publishedNotes(await response.json())
    return Response.json({ releases, offline: false }, { headers })
  } catch {
    return Response.json({ releases: [], offline: true }, { headers })
  }
}
