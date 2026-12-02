import { createFileRoute } from '@tanstack/react-router'
import { pipeline, Readable } from 'node:stream'
import sharp from 'sharp'
import { openArchiveFile } from '~/server/archive.server'
import { requireWorkspace } from '~/server/workspace.server'

// Types a browser may render in place. Everything else is sent as a download: these files were
// uploaded by the backed-up app's users, so nothing here may run as a page of this console.
const INLINE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/(mp4|webm|quicktime)|audio\/[\w.+-]+|application\/pdf|text\/plain)$/
const THUMBABLE = /^image\/(png|jpeg|gif|webp|avif|tiff)$/

// GET /api/run-file?run=<runId>&file=<zip entry>[&thumb=1][&download=1]
// Streams one stored file out of a backup archive opened with `openRunArchive`.
export const Route = createFileRoute('/api/run-file')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const ctx = await requireWorkspace('download').catch(() => null)
        if (!ctx) return new Response('Unauthorized', { status: 401 })
        const url = new URL(request.url)
        const runId = url.searchParams.get('run') ?? ''
        const entry = url.searchParams.get('file') ?? ''

        const rangeHeader = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '')
        const thumb = url.searchParams.get('thumb') === '1'
        let file: Awaited<ReturnType<typeof openArchiveFile>>
        try {
          // Probe first without a range: the size is needed to validate one.
          file = await openArchiveFile(ctx.ws.id, runId, entry)
        } catch {
          return new Response('Archive is not open', { status: 409 })
        }
        if (!file) return new Response('Not found', { status: 404 })
        const { info } = file
        const type = info.contentType.split(';')[0].trim().toLowerCase()
        const headers: Record<string, string> = {
          'Cache-Control': 'private, max-age=600',
          'X-Content-Type-Options': 'nosniff',
        }
        // No scripts, no same-origin access, whatever the file turns out to contain. (PDFs are left
        // out: browsers refuse to open their PDF viewer inside a sandbox, and a PDF can't script us.)
        if (type !== 'application/pdf') headers['Content-Security-Policy'] = 'sandbox'

        if (thumb) {
          if (!THUMBABLE.test(type)) {
            file.stream.destroy()
            return new Response('No thumbnail for this type', { status: 415 })
          }
          // pipeline (not pipe): a rejected image or an aborted request must also destroy the zip entry
          // stream, or the archive file can never be closed.
          const resized = pipeline(file.stream, sharp({ limitInputPixels: 80_000_000, failOn: 'none' }).rotate().resize(360, 360, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }), () => {})
          return new Response(Readable.toWeb(resized) as ReadableStream, { headers: { ...headers, 'Content-Type': 'image/webp' } })
        }

        const ext = /\.[a-z0-9]{1,8}$/i.exec(info.entry)?.[0] ?? ''
        const inline = INLINE.test(type) && url.searchParams.get('download') !== '1'
        headers['Content-Type'] = inline ? type : 'application/octet-stream'
        headers['Content-Disposition'] = `${inline ? 'inline' : 'attachment'}; filename="${info.id.replace(/[^\w.-]/g, '_')}${ext}"`

        if (file.seekable) headers['Accept-Ranges'] = 'bytes'
        if (file.seekable && rangeHeader) {
          const start = Number(rangeHeader[1])
          const end = Math.min(rangeHeader[2] ? Number(rangeHeader[2]) : info.size - 1, info.size - 1)
          file.stream.destroy()
          if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
          const part = await openArchiveFile(ctx.ws.id, runId, entry, { start, end })
          if (!part) return new Response('Not found', { status: 404 })
          return new Response(Readable.toWeb(part.stream) as ReadableStream, {
            status: 206,
            headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${info.size}`, 'Content-Length': String(end - start + 1) },
          })
        }
        return new Response(Readable.toWeb(file.stream) as ReadableStream, { headers: { ...headers, 'Content-Length': String(info.size) } })
      },
    },
  },
})
