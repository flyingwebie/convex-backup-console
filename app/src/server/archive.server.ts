import { ARCHIVE_CLOSED } from '~/lib/archive'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import { audit, db } from './db.server'
import { decryptStream } from './encryption.server'
import { env } from './env.server'
import { openDestination, type DestinationRow } from './storage.server'

/**
 * Browsing inside a stored backup (Runs → Contents → Files / document preview).
 *
 * A backup is one zip in a destination, possibly age-encrypted, so nothing in it can be read in
 * place. The first time someone opens an archive it is downloaded (and decrypted) once into
 * `<dataDir>/tmp/browse/<runId>.zip` and indexed; after that single entries are read straight out of
 * the local zip with random access. Opened archives are dropped after `IDLE_MS` without use, and at
 * most `MAX_OPEN` are kept, so the disk cost stays bounded at a couple of archives.
 */

const IDLE_MS = 30 * 60_000
const MAX_OPEN = 2

export type ArchiveFile = {
  /** Entry path inside the zip, e.g. `_storage/kg2abc.png`. */
  entry: string
  /** Convex storage id (the entry's basename without extension). */
  id: string
  contentType: string
  size: number
  sha256: string | null
  createdAt: number | null
}

export type FileGroup = 'image' | 'video' | 'audio' | 'document' | 'other'

type Archive = {
  workspaceId: string
  runId: string
  state: 'preparing' | 'ready' | 'error'
  file: string
  /** Bytes downloaded so far / expected (the stored object's size), for the progress bar. */
  bytes: number
  total: number | null
  error?: string
  lastUsed: number
  zip?: yauzl.ZipFile
  entries?: Map<string, yauzl.Entry>
  files?: ArchiveFile[]
}

const g = globalThis as { __archives?: Map<string, Archive>; __archiveSweep?: NodeJS.Timeout; __archiveDirCleaned?: boolean }
const archives = (g.__archives ??= new Map())

const browseDir = () => path.join(env.dataDir, 'tmp', 'browse')

const EXT_TYPE: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  md: 'text/markdown',
  html: 'text/html',
  xml: 'application/xml',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

export function fileGroup(contentType: string): FileGroup {
  if (contentType.startsWith('image/')) return 'image'
  if (contentType.startsWith('video/')) return 'video'
  if (contentType.startsWith('audio/')) return 'audio'
  if (contentType === 'application/pdf' || contentType.startsWith('text/') || /json|xml|word|sheet|excel|presentation|msword/.test(contentType)) return 'document'
  return 'other'
}

function close(a: Archive) {
  try {
    a.zip?.close()
  } catch {
    // already closed
  }
  a.zip = undefined
  a.entries = undefined
  a.files = undefined
  void fs.promises.rm(a.file, { force: true })
  void fs.promises.rm(`${a.file}.part`, { force: true })
}

/** Forgets an opened archive and removes its local copy (also called when the run is deleted). */
export function dropArchive(runId: string) {
  const a = archives.get(runId)
  if (!a) return
  archives.delete(runId)
  // A download still in flight notices it was dropped when it finishes and cleans up after itself.
  if (a.state !== 'preparing') close(a)
}

function sweep() {
  const now = Date.now()
  for (const a of archives.values()) if (a.state !== 'preparing' && now - a.lastUsed > IDLE_MS) dropArchive(a.runId)
  const ready = [...archives.values()].filter((a) => a.state === 'ready').sort((x, y) => y.lastUsed - x.lastUsed)
  for (const a of ready.slice(MAX_OPEN)) dropArchive(a.runId)
}

function openZip(file: string): Promise<yauzl.ZipFile> {
  // autoClose off: the file stays open so single entries can be streamed later, any number at a time.
  return new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => (err ? reject(err) : resolve(zip!))))
}

function entryStream(zip: yauzl.ZipFile, entry: yauzl.Entry, range?: { start: number; end: number }): Promise<Readable> {
  return new Promise((resolve, reject) => {
    const done = (err: Error | null, s?: Readable) => (err ? reject(err) : resolve(s!))
    if (range) zip.openReadStream(entry, range, done)
    else zip.openReadStream(entry, done)
  })
}

const STORAGE_FILE = /(?:^|\/)_storage\/([^/]+)$/

/** Reads the central directory (no file contents) plus `_storage/documents.jsonl` for file metadata. */
async function index(a: Archive) {
  const zip = await openZip(a.file)
  try {
    await indexZip(a, zip)
  } catch (err) {
    zip.close() // not yet reachable through `a.zip`, so nothing else would release the file
    throw err
  }
}

async function indexZip(a: Archive, zip: yauzl.ZipFile) {
  const entries = new Map<string, yauzl.Entry>()
  await new Promise<void>((resolve, reject) => {
    zip.on('entry', (e: yauzl.Entry) => {
      if (!e.fileName.endsWith('/')) entries.set(e.fileName, e)
      zip.readEntry()
    })
    zip.on('end', resolve)
    zip.on('error', reject)
    zip.readEntry()
  })
  const meta = new Map<string, { contentType?: string; sha256?: string; _creationTime?: number }>()
  for (const [name, entry] of entries) {
    if (!/(?:^|\/)_storage\/documents\.jsonl$/.test(name)) continue
    for await (const line of createInterface({ input: await entryStream(zip, entry), crlfDelay: Infinity })) {
      if (!line.trim()) continue
      try {
        const doc = JSON.parse(line) as { _id?: string; contentType?: string; sha256?: string; _creationTime?: number }
        if (doc._id) meta.set(doc._id, doc)
      } catch {
        // one unreadable metadata line shouldn't hide every file
      }
    }
  }
  const files: ArchiveFile[] = []
  for (const [name, entry] of entries) {
    const m = STORAGE_FILE.exec(name)
    if (!m || m[1].endsWith('.jsonl')) continue
    const dot = m[1].lastIndexOf('.')
    const id = dot > 0 ? m[1].slice(0, dot) : m[1]
    const ext = dot > 0 ? m[1].slice(dot + 1).toLowerCase() : ''
    const info = meta.get(id)
    files.push({
      entry: name,
      id,
      contentType: info?.contentType || EXT_TYPE[ext] || 'application/octet-stream',
      size: entry.uncompressedSize,
      sha256: info?.sha256 ?? null,
      createdAt: info?._creationTime ? Math.round(info._creationTime) : null,
    })
  }
  files.sort((x, y) => (y.createdAt ?? 0) - (x.createdAt ?? 0) || x.id.localeCompare(y.id))
  a.zip = zip
  a.entries = entries
  a.files = files
}

async function prepare(a: Archive, copy: DestinationRow & { object_key: string }) {
  const part = `${a.file}.part`
  let source: Readable | undefined
  try {
    await fs.promises.mkdir(browseDir(), { recursive: true })
    source = await openDestination(copy).get(copy.object_key)
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        a.bytes += chunk.length
        cb(null, chunk)
      },
    })
    const counted = source.pipe(meter)
    source.on('error', (e) => counted.destroy(e))
    counted.on('close', () => source?.destroy())
    await pipeline(copy.object_key.endsWith('.age') ? await decryptStream(a.workspaceId, counted) : counted, fs.createWriteStream(part))
    await fs.promises.rename(part, a.file)
    await index(a)
    a.state = 'ready'
    a.lastUsed = Date.now()
  } catch (err) {
    a.state = 'error'
    a.error = err instanceof Error ? err.message : String(err)
    source?.destroy()
    await fs.promises.rm(part, { force: true }).catch(() => {})
    await fs.promises.rm(a.file, { force: true }).catch(() => {})
  }
  // Dropped (run deleted, or evicted) while it was downloading.
  if (archives.get(a.runId) !== a) close(a)
  sweep()
}

export type ArchiveStatus =
  | { state: 'closed' }
  | { state: 'preparing'; bytes: number; total: number | null }
  | { state: 'ready'; files: number }
  | { state: 'error'; error: string }

function status(a: Archive | undefined): ArchiveStatus {
  if (!a) return { state: 'closed' }
  if (a.state === 'preparing') return { state: 'preparing', bytes: a.bytes, total: a.total }
  if (a.state === 'error') return { state: 'error', error: a.error ?? 'Could not open the archive' }
  return { state: 'ready', files: a.files?.length ?? 0 }
}

function owned(workspaceId: string, runId: string) {
  const a = archives.get(runId)
  return a && a.workspaceId === workspaceId ? a : undefined
}

export function archiveStatus(workspaceId: string, runId: string): ArchiveStatus {
  const a = owned(workspaceId, runId)
  if (a?.state === 'ready') a.lastUsed = Date.now()
  return status(a)
}

/** Starts downloading + indexing a backup's archive in the background (no-op if already open). */
export function openArchive(workspaceId: string, runId: string, actor: string): ArchiveStatus {
  if (!g.__archiveDirCleaned) {
    // Anything left in the browse folder belongs to a previous process — nothing references it now.
    g.__archiveDirCleaned = true
    fs.rmSync(browseDir(), { recursive: true, force: true })
  }
  g.__archiveSweep ??= setInterval(sweep, 60_000).unref()
  const existing = owned(workspaceId, runId)
  if (existing && existing.state !== 'error') return status(existing)

  const run = db().prepare('SELECT bytes FROM runs WHERE id = ? AND workspace_id = ?').get(runId, workspaceId) as { bytes: number | null } | undefined
  if (!run) throw new Error('Run not found')
  const copy = db()
    .prepare(
      `SELECT c.object_key, d.* FROM run_copies c JOIN destinations d ON d.id = c.destination_id
       WHERE c.run_id = ? AND c.status = 'ok' AND c.deleted_at IS NULL ORDER BY d.kind = 'local' DESC LIMIT 1`,
    )
    .get(runId) as (DestinationRow & { object_key: string }) | undefined
  if (!copy) throw new Error('No stored copy of this backup is left to open')

  const a: Archive = {
    workspaceId,
    runId,
    state: 'preparing',
    file: path.join(browseDir(), `${runId.replace(/[^a-zA-Z0-9_-]/g, '')}.zip`),
    bytes: 0,
    total: run.bytes,
    lastUsed: Date.now(),
  }
  audit(workspaceId, actor, 'backup.browsed', { runId, key: copy.object_key, destination: copy.name })
  archives.set(runId, a)
  prepare(a, copy).catch((err) => {
    a.state = 'error'
    a.error = err instanceof Error ? err.message : String(err)
  })
  return status(a)
}

function ready(workspaceId: string, runId: string) {
  const a = owned(workspaceId, runId)
  if (!a || a.state !== 'ready' || !a.zip || !a.entries || !a.files) throw new Error(ARCHIVE_CLOSED)
  // The local copy must not outlive the backup: once retention or a delete removed the last stored
  // copy, the cached archive goes too.
  if (!db().prepare("SELECT 1 FROM run_copies WHERE run_id = ? AND status = 'ok' AND deleted_at IS NULL LIMIT 1").get(runId)) {
    dropArchive(runId)
    throw new Error(ARCHIVE_CLOSED)
  }
  a.lastUsed = Date.now()
  return a as Archive & { zip: yauzl.ZipFile; entries: Map<string, yauzl.Entry>; files: ArchiveFile[] }
}

export function listArchiveFiles(workspaceId: string, runId: string, opts: { group?: FileGroup; query?: string; offset: number; limit: number }) {
  const a = ready(workspaceId, runId)
  const counts: Record<FileGroup | 'all', number> = { all: a.files.length, image: 0, video: 0, audio: 0, document: 0, other: 0 }
  for (const f of a.files) counts[fileGroup(f.contentType)]++
  const q = opts.query?.trim().toLowerCase()
  const matched = a.files.filter((f) => (!opts.group || fileGroup(f.contentType) === opts.group) && (!q || f.id.toLowerCase().includes(q) || f.contentType.toLowerCase().includes(q)))
  return { counts, total: matched.length, bytes: matched.reduce((n, f) => n + f.size, 0), items: matched.slice(opts.offset, opts.offset + opts.limit) }
}

/** One stored file as a stream. `range` (inclusive byte offsets) is honoured only for entries the zip
 * stores uncompressed — the usual case for media — which is what lets a video seek. */
export async function openArchiveFile(workspaceId: string, runId: string, entryName: string, range?: { start: number; end: number }) {
  const a = ready(workspaceId, runId)
  const info = a.files.find((f) => f.entry === entryName)
  const entry = a.entries.get(entryName)
  if (!info || !entry) return null
  const seekable = entry.compressionMethod === 0 && !entry.isEncrypted()
  const partial = seekable && range ? { start: range.start, end: range.end + 1 } : undefined
  return { info, seekable, partial: Boolean(partial), stream: await entryStream(a.zip, entry, partial) }
}

const MAX_LINE = 32_000

/** A page of raw documents (one JSON string each) from `<table>/documents.jsonl`. */
export async function readArchiveDocuments(workspaceId: string, runId: string, table: string, offset: number, limit: number) {
  const a = ready(workspaceId, runId)
  const entry = a.entries.get(`${table}/documents.jsonl`)
  if (!entry) throw new Error(`Table ${table} is not in this backup`)
  const input = await entryStream(a.zip, entry)
  const docs: { json: string; truncated: boolean }[] = []
  let seen = 0
  let more = false
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue
      if (seen++ < offset) continue
      if (docs.length >= limit) {
        more = true
        break
      }
      docs.push(line.length > MAX_LINE ? { json: line.slice(0, MAX_LINE), truncated: true } : { json: line, truncated: false })
    }
  } finally {
    input.destroy()
  }
  return { docs, more }
}
