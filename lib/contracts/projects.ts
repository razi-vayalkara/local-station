import { z } from "zod"

import { successEnvelopeSchema } from "./api.ts"

export const projectIcons = [
  "folder-open",
  "code-xml",
  "terminal",
  "rocket",
  "globe",
  "database",
  "server",
  "layers",
  "box",
  "git-branch",
  "cloud",
  "smartphone",
  "monitor",
  "palette",
  "shopping-bag",
  "briefcase",
  "book-open",
  "flask-conical",
  "bot",
  "zap",
  "star",
] as const
export const projectColors = [
  "gray",
  "red",
  "orange",
  "green",
  "blue",
  "purple",
  "pink",
] as const
export const projectAppearanceSchema = z
  .object({
    icon: z.enum(projectIcons),
    color: z.enum(projectColors),
  })
  .strict()
export type ProjectAppearance = z.infer<typeof projectAppearanceSchema>
export const defaultProjectAppearance: ProjectAppearance = {
  icon: "folder-open",
  color: "gray",
}

export const projectIdSchema = z.uuid()
export const projectNameSchema = z.string().trim().min(1).max(120)
export const projectDescriptionSchema = z.string().trim().max(2_000).nullable()
export const windowsAbsolutePathSchema = z
  .string()
  .trim()
  .min(3)
  .max(32_767)
  .refine((value) => !value.includes("\0"), "Path contains an invalid null byte.")
  .refine(
    (value) => /^[A-Za-z]:[\\/]/.test(value),
    "A drive-qualified absolute Windows path is required."
  )
  .refine(
    (value) => !/^(?:[\\/]{2}|[\\/][.?][\\/])/.test(value),
    "Network and device namespace paths are not supported."
  )

export const directoryAvailabilitySchema = z.enum([
  "available",
  "missing",
  "inaccessible",
  "unsupported",
])

export const projectSummarySchema = z.object({
  id: projectIdSchema,
  appearance: projectAppearanceSchema.optional(),
  name: projectNameSchema,
  description: projectDescriptionSchema,
  rootPath: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  serviceCount: z.number().int().nonnegative(),
})

export const projectDetailsSchema = projectSummarySchema.extend({
  directoryAvailability: directoryAvailabilitySchema,
})

export const projectListResponseSchema = successEnvelopeSchema(
  z.object({ projects: z.array(projectSummarySchema) })
)
export const projectResponseSchema = successEnvelopeSchema(projectDetailsSchema)
const folderSegment = z
  .string()
  .min(1)
  .max(120)
  .refine(
    (value) =>
      value === value.trim() &&
      !/[<>:"/\\|?*\x00-\x1f]/.test(value) &&
      !value.endsWith(".") &&
      !/^(?:\.git|con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(
        value
      ),
    "Use a valid Windows folder name."
  )

const repositorySchema = z
  .object({
    folder: z.string().max(240),
    mode: z.enum(["fresh", "clone"]),
    remote: z
      .string()
      .trim()
      .max(2048)
      .refine(
        (value) =>
          !value ||
          /^(?:(?:https:\/\/|ssh:\/\/(?:git@)?)[a-z0-9][a-z0-9.-]*(?::\d{1,5})?\/|git@[a-z0-9][a-z0-9.-]*:)[a-z0-9_~.][a-z0-9_~./%-]*$/i.test(
            value
          ),
        "Use an HTTPS or SSH Git URL without embedded credentials."
      ),
  })
  .strict()
  .refine(
    (r) => r.mode !== "clone" || !!r.remote,
    "Enter a remote URL to clone."
  )

export const projectSetupSchema = z
  .object({
    name: folderSegment,
    description: projectDescriptionSchema.optional().default(null),
    appearance: projectAppearanceSchema.optional(),
    basePath: windowsAbsolutePathSchema,
    layout: z.enum(["single", "nested"]),
    repositories: z.array(repositorySchema).min(1).max(20),
  })
  .strict()
  .superRefine(({ layout, repositories }, ctx) => {
    if (layout === "single") {
      if (repositories.length !== 1 || repositories[0]?.folder !== "")
        ctx.addIssue({
          code: "custom",
          message: "A single repository belongs at the project root.",
        })
      return
    }
    const seen: string[] = []
    for (const repo of repositories) {
      const parts = repo.folder.split(/[\\/]/)
      if (parts.some((part) => !folderSegment.safeParse(part).success)) {
        ctx.addIssue({
          code: "custom",
          message: "Enter relative folder names, for example apps/web.",
        })
        return
      }
      const key = parts.join("/").toUpperCase() + "/"
      if (seen.some((path) => key.startsWith(path) || path.startsWith(key))) {
        ctx.addIssue({
          code: "custom",
          message:
            "Repository folders must be distinct and cannot contain each other.",
        })
        return
      }
      seen.push(key)
    }
  })
export type ProjectSetup = z.output<typeof projectSetupSchema>
export const PROJECT_SETUP_TIMEOUT_MS = 240_000

export const registrationSchema = z.object({
  name: projectNameSchema,
  description: projectDescriptionSchema.optional().default(null),
  appearance: projectAppearanceSchema.optional(),
  rootPath: windowsAbsolutePathSchema,
}).strict()
export const projectCreateSchema = z.union([registrationSchema,projectSetupSchema])
export const projectUpdateSchema = z
  .object({
    appearance: projectAppearanceSchema.optional(),
    importAppearance: projectAppearanceSchema.optional(),
    name: projectNameSchema.optional(),
    description: projectDescriptionSchema.optional(),
    rootPath: windowsAbsolutePathSchema.optional(),
  })
  .strict()
  .refine((value) => !value.importAppearance || Object.keys(value).length === 1, "Import icons separately.")
  .refine((value) => Object.keys(value).length > 0, "At least one update is required.")

export const removalConfirmation = z.strictObject({
  keyword: z.literal("REMOVE"),
  serviceCount: z.int().nonnegative(),
  rootPath: windowsAbsolutePathSchema,
})
export const projectRemovalResponseSchema = successEnvelopeSchema(
  z.object({ id: projectIdSchema, removed: z.literal(true) })
)

export const filesystemRootSchema = z.object({ path: z.string(), label: z.string() })
export const filesystemRootsResponseSchema = successEnvelopeSchema(
  z.object({ roots: z.array(filesystemRootSchema) })
)
export const directoryEntrySchema = z.object({ name: z.string(), path: z.string() })
export const directoryListingQuerySchema = z.object({
  path: windowsAbsolutePathSchema,
  limit: z.coerce.number().int().min(1).max(500).default(200),
})
export const directoryListingResponseSchema = successEnvelopeSchema(
  z.object({
    currentPath: z.string(),
    parentPath: z.string().nullable(),
    directories: z.array(directoryEntrySchema),
    truncated: z.boolean(),
    limit: z.number().int().positive(),
  })
)
export const directoryValidationSchema = z.object({ path: windowsAbsolutePathSchema }).strict()
export const directoryValidationResponseSchema = successEnvelopeSchema(
  z.object({
    displayPath: z.string(),
    exists: z.boolean(),
    accessible: z.boolean(),
    supported: z.boolean(),
    isDirectory: z.boolean(),
    suggestedName: z.string(),
  })
)

export type ProjectSummary = z.infer<typeof projectSummarySchema>
export type ProjectDetails = z.infer<typeof projectDetailsSchema>
export type ProjectCreateInput = z.input<typeof projectCreateSchema>
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>
export type DirectoryListing = z.infer<typeof directoryListingResponseSchema>["data"]
export type DirectoryValidation = z.infer<typeof directoryValidationResponseSchema>["data"]
