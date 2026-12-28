import { execFile } from "node:child_process"
import { lstat, mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import {
  PROJECT_SETUP_TIMEOUT_MS,
  type ProjectSetup,
} from "../../../lib/contracts/projects.ts"
import { FilesystemError, inspectDirectory } from "./filesystem.ts"

const run = promisify(execFile)

async function git(cwd: string, args: string[], signal: AbortSignal) {
  try {
    await run("git.exe", ["-c", "core.hooksPath=NUL", ...args], {
      cwd,
      signal,
      windowsHide: true,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) =>
            /^(?:path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|temp|tmp|home|userprofile|homedrive|homepath|localappdata|appdata|programdata|ssh_auth_sock|https?_proxy|no_proxy)$/i.test(
              key
            )
          )
        ),
        NODE_ENV: process.env.NODE_ENV,
        GIT_ALLOW_PROTOCOL: "https:ssh",
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "never",
        GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes",
        GIT_CEILING_DIRECTORIES: path.dirname(cwd),
      },
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new FilesystemError("GIT_NOT_FOUND", "Git is unavailable.")
    throw new FilesystemError("GIT_SETUP_FAILED", "Git setup failed.")
  }
}

async function ensureVacant(destination: string) {
  try {
    await lstat(destination)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
  throw new FilesystemError(
    "PROJECT_FOLDER_EXISTS",
    "The project folder already exists."
  )
}

// Only the private staging directory is disposable. Never remove the published path.
export async function setupProject(
  input: ProjectSetup,
  findExisting: (path: string) => Promise<unknown>,
  runGit = git
) {
  const { displayPath: base } = await inspectDirectory(input.basePath)
  const destination = path.join(base, input.name)
  const signal = AbortSignal.timeout(PROJECT_SETUP_TIMEOUT_MS)
  try {
    if (await findExisting(destination))
      throw new FilesystemError(
        "PROJECT_FOLDER_EXISTS",
        "A project already uses this path."
      )
    await ensureVacant(destination)
    const stage = await mkdtemp(path.join(base, ".devstation-"))
    try {
      // Build the entire directory skeleton before any checkout can add files.
      for (const { folder } of input.repositories) {
        if (folder) {
          const target = path.join(stage, folder)
          await mkdir(path.dirname(target), { recursive: true })
          await mkdir(target)
        }
      }
      for (const repo of input.repositories) {
        const target = path.join(stage, repo.folder)
        if (repo.mode === "clone") {
          await runGit(
            target,
            ["clone", "--quiet", "--", repo.remote, "."],
            signal
          )
        } else {
          await runGit(target, ["init", "--quiet"], signal)
          if (repo.remote)
            await runGit(
              target,
              ["remote", "add", "origin", repo.remote],
              signal
            )
        }
      }
      await ensureVacant(destination)
      signal.throwIfAborted()
      await rename(stage, destination)
      return destination
    } catch (error) {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 })
      throw error
    }
  } catch (error) {
    if (error instanceof FilesystemError) throw error
    throw new FilesystemError(
      "PROJECT_SETUP_FAILED",
      "Could not create the project folder."
    )
  }
}
