import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { archiveStatus, listArchiveFiles, openArchive, readArchiveDocuments } from './archive.server'
import { requireWorkspace } from './workspace.server'

/**
 * Server functions behind the backup-contents sheet's Files tab and document preview. All of them
 * need the `download` permission: browsing an archive exposes the same data as downloading it.
 */

const parse =
  <T extends z.ZodType>(schema: T) =>
  (data: unknown) =>
    schema.parse(data) as z.infer<T>
const byId = z.object({ id: z.string() })

/** Starts fetching a backup's archive so its files and documents can be browsed. Returns at once. */
export const openRunArchive = createServerFn({ method: 'POST' })
  .validator(parse(byId))
  .handler(async ({ data }) => {
    const { ws, user } = await requireWorkspace('download')
    return openArchive(ws.id, data.id, user.email)
  })

export const getRunArchive = createServerFn({ method: 'GET' })
  .validator(parse(byId))
  .handler(async ({ data }) => {
    const { ws } = await requireWorkspace('download')
    return archiveStatus(ws.id, data.id)
  })

export const getRunFiles = createServerFn({ method: 'GET' })
  .validator(
    parse(
      z.object({
        id: z.string(),
        group: z.enum(['image', 'video', 'audio', 'document', 'other']).optional(),
        query: z.string().max(200).optional(),
        offset: z.number().int().nonnegative().default(0),
        limit: z.number().int().min(1).max(200).default(60),
      }),
    ),
  )
  .handler(async ({ data }) => {
    const { ws } = await requireWorkspace('download')
    return listArchiveFiles(ws.id, data.id, data)
  })

export const getRunDocuments = createServerFn({ method: 'GET' })
  .validator(parse(z.object({ id: z.string(), table: z.string().min(1).max(500), offset: z.number().int().nonnegative().default(0) })))
  .handler(async ({ data }) => {
    const { ws } = await requireWorkspace('download')
    return readArchiveDocuments(ws.id, data.id, data.table, data.offset, 20)
  })
