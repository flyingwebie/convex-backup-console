import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  File as FileIcon,
  FileSearch,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  Minus,
  Music,
  Search,
  TriangleAlert,
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isArchiveClosed } from '~/lib/archive'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import { Progress } from '~/components/ui/progress'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '~/components/ui/sheet'
import { Skeleton } from '~/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { BreadcrumbTrail, EntityChip, PipelineSteps, entityHref } from '~/components/viz'
import { formatBytes, formatDate, timeAgo } from '~/lib/format'
import { deriveRunSteps } from '~/lib/run-steps'
import { useAction } from '~/lib/use-action'
import { useWorkspace } from '~/lib/use-workspace'
import { cn } from '~/lib/utils'
import { getRunArchive, getRunDocuments, getRunFiles, openRunArchive } from '~/server/archive-fns'
import type { ArchiveFile, ArchiveStatus, FileGroup } from '~/server/archive.server'
import { getRunContents, inspectRun, type RunView } from '~/server/fns'

type Contents = Awaited<ReturnType<typeof getRunContents>>
type Destination = { id: string; name: string; kind?: string }

function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined) return <Badge variant="secondary">new</Badge>
  const d = now - before
  if (d === 0) return <span className="text-muted-foreground inline-flex items-center gap-1 text-xs"><Minus className="size-3" /> 0</span>
  const up = d > 0
  return (
    <span className={`inline-flex items-center gap-1 font-mono text-xs tabular-nums ${up ? 'text-success' : 'text-warning'}`}>
      {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
      {up ? '+' : ''}
      {d.toLocaleString()}
    </span>
  )
}

/** Tracks the server-side copy of a backup's archive: closed → preparing (with progress) → ready. */
function useArchive(runId: string | null, enabled: boolean) {
  const open = useServerFn(openRunArchive)
  const get = useServerFn(getRunArchive)
  const [status, setStatus] = useState<ArchiveStatus>({ state: 'closed' })
  // Answers for a run the sheet has since moved away from must not land on the current one.
  const current = useRef(runId)
  current.current = runId

  useEffect(() => {
    setStatus({ state: 'closed' })
    if (!runId || !enabled) return
    let alive = true
    // Someone may have opened this archive a few minutes ago — pick that up instead of asking again.
    void get({ data: { id: runId } }).then((s) => alive && setStatus(s), () => {})
    return () => {
      alive = false
    }
  }, [runId, enabled])

  useEffect(() => {
    if (status.state !== 'preparing' || !runId) return
    let alive = true
    const t = setInterval(() => void get({ data: { id: runId } }).then((s) => alive && setStatus(s), () => {}), 1000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [status.state, runId])

  async function start() {
    if (!runId) return
    try {
      const s = await open({ data: { id: runId } })
      if (current.current === runId) setStatus(s)
    } catch (err) {
      if (current.current === runId) setStatus({ state: 'error', error: err instanceof Error ? err.message : String(err) })
    }
  }
  /** The server closed the archive (idle, evicted, backup removed): back to the "Open archive" gate. */
  const closed = () => setStatus({ state: 'closed' })
  return { status, start, closed }
}

type Archive = ReturnType<typeof useArchive>

/**
 * Shown wherever looking inside the archive needs it opened first (Files tab, a table's documents).
 * Opening is explicit because it costs something real: the whole backup is fetched from storage.
 */
function ArchiveGate({ archive, run, source, what }: { archive: Archive; run: RunView; source: string | null; what: string }) {
  const { can } = useWorkspace()
  const { status, start } = archive
  if (!can('download')) return <Note>Your role can't open backups. Ask an operator or admin to look inside this one.</Note>
  if (!source) return <Note>This backup's file was removed from storage, so it can no longer be opened. The numbers above were recorded when the backup was made.</Note>
  if (status.state === 'preparing') {
    const pct = status.total ? Math.min(100, Math.round((status.bytes / status.total) * 100)) : null
    return (
      <div className="space-y-2 rounded-lg border p-4">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="font-medium">Fetching the archive from {source}…</span>
          <span className="text-muted-foreground font-mono text-xs tabular-nums">
            {formatBytes(status.bytes)}{status.total ? ` of ${formatBytes(status.total)}` : ''}{pct != null ? ` · ${pct}%` : ''}
          </span>
        </div>
        <Progress value={pct ?? 0} className="h-1.5" />
        <p className="text-muted-foreground text-xs">You can keep this panel open or come back — it carries on in the background.</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{status.state === 'error' ? "The archive couldn't be opened" : `Open the archive to ${what}`}</p>
        <p className={cn('mt-0.5 text-xs', status.state === 'error' ? 'text-danger' : 'text-muted-foreground')}>
          {status.state === 'error'
            ? status.error
            : `The console fetches this backup (${formatBytes(run.bytes)}) from ${source} once${run.encrypted ? ', decrypts it' : ''} and keeps it ready for 30 minutes.`}
        </p>
      </div>
      <Button size="sm" onClick={start}>
        <FolderOpen /> {status.state === 'error' ? 'Try again' : 'Open archive'}
      </Button>
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground rounded-lg border border-dashed p-5 text-sm">{children}</p>
}

export function RunContents({ run, destinations = [], onClose }: { run: RunView | null; destinations?: Destination[]; onClose: () => void }) {
  const load = useServerFn(getRunContents)
  const inspect = useServerFn(inspectRun)
  const router = useRouter()
  const { can } = useWorkspace()
  const { run: act, pending } = useAction()
  const [data, setData] = useState<Contents | null>(null)
  const [tab, setTab] = useState('tables')
  const archive = useArchive(run?.id ?? null, can('download'))

  async function refresh(id: string) {
    setData(null)
    setData(await load({ data: { id } }))
  }
  useEffect(() => {
    setTab('tables')
    if (run) void refresh(run.id)
  }, [run?.id])

  const m = data?.manifest
  const totalRows = m?.tables.reduce((a, t) => a + t.rows, 0) ?? 0
  const destName = (id: string) => destinations.find((d) => d.id === id)?.name ?? 'a deleted destination'
  const stored = run?.copies.filter((c) => c.status === 'ok' && !c.deleted) ?? []
  // The archive is read from a local disk copy when there is one (same choice the server makes).
  const sourceCopy = stored.find((c) => destinations.find((d) => d.id === c.destination_id)?.kind === 'local') ?? stored[0]
  const source = sourceCopy ? destName(sourceCopy.destination_id) : null

  return (
    <Sheet open={run !== null} onOpenChange={(o) => !o && onClose()}>
      {/* Wide on purpose: table names, counts, deltas and a media grid all need room. The side-scoped
          classes are required to beat the Sheet's own `data-[side=right]:sm:max-w-sm`. */}
      <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[min(76rem,94vw)]">
        <SheetHeader className="gap-3 border-b p-6 pr-14">
          <div>
            <SheetTitle className="text-lg">{run ? `Backup of ${run.instance_name}` : 'Backup contents'}</SheetTitle>
            <SheetDescription className="font-mono text-xs">
              {run && `${formatDate(run.started_at)} · ${formatBytes(run.bytes)}${run.encrypted ? ' · encrypted' : ''}`}
            </SheetDescription>
          </div>
          {run && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <BreadcrumbTrail>
                <EntityChip kind="run" name={`Run ${run.id.slice(0, 7)}`} size="md" />
                {run.job_id && <EntityChip kind="job" name={run.job_name} {...entityHref('job', run.job_id)} size="md" />}
                {run.instance_id && <EntityChip kind="instance" name={run.instance_name} {...entityHref('instance', run.instance_id)} size="md" />}
              </BreadcrumbTrail>
              <span className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                {stored.length > 0 ? 'Stored in' : 'No longer stored'}
                {run.copies.map((c) => (
                  <EntityChip
                    key={c.destination_id}
                    kind="destination"
                    name={destName(c.destination_id)}
                    status={c.status === 'ok' && !c.deleted ? 'success' : c.status === 'failed' ? 'danger' : 'neutral'}
                    meta={c.deleted ? `removed ${timeAgo(c.deleted_at)}` : c.status === 'failed' ? 'upload failed' : undefined}
                    size="sm"
                    className={c.deleted ? 'text-muted-foreground max-w-none' : 'max-w-none'}
                  />
                ))}
              </span>
            </div>
          )}
        </SheetHeader>
        <div className="space-y-6 p-6">
          {!data || !run ? (
            <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
          ) : !m ? (
            <div className="space-y-3 rounded-lg border p-5 text-sm">
              <p>This backup was made before contents were recorded.</p>
              {can('download') && (
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() => act(async () => { await inspect({ data: { id: run.id } }); await refresh(run.id); await router.invalidate() }, { success: 'Backup inspected' })}
                >
                  <FileSearch /> {pending ? 'Downloading & inspecting…' : 'Inspect now'}
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Tile value={m.tables.length.toLocaleString()} label="tables" />
                <Tile value={totalRows.toLocaleString()} label="documents" />
                <Tile value={m.files.count.toLocaleString()} label={`stored files · ${formatBytes(m.files.bytes)}`} />
                <Tile value={formatBytes(run.bytes)} label={run.encrypted ? 'archive size · age-encrypted' : 'archive size'} icon={run.encrypted ? Lock : undefined} />
              </div>
              <PipelineSteps steps={deriveRunSteps(run)} />

              <Tabs value={tab} onValueChange={setTab} className="gap-4">
                <TabsList>
                  <TabsTrigger value="tables" className="px-3">Tables <span className="text-muted-foreground font-mono text-xs">{m.tables.length}</span></TabsTrigger>
                  <TabsTrigger value="files" className="px-3">Files <span className="text-muted-foreground font-mono text-xs">{m.files.count.toLocaleString()}</span></TabsTrigger>
                </TabsList>
                <TabsContent value="tables">
                  <TablesTab run={run} data={data} archive={archive} source={source} />
                </TabsContent>
                <TabsContent value="files">
                  {m.files.count === 0 ? (
                    <Note>This backup has no stored files — either the instance has none, or the job backs up the database only.</Note>
                  ) : archive.status.state === 'ready' ? (
                    <FilesTab runId={run.id} onClosed={archive.closed} />
                  ) : (
                    <ArchiveGate archive={archive} run={run} source={source} what="browse and preview its files" />
                  )}
                </TabsContent>
              </Tabs>

              {(run.sha256 || (m.convexVersion && m.convexVersion !== 'unknown')) && (
                <dl className="text-muted-foreground grid gap-x-6 gap-y-1 border-t pt-4 text-xs sm:grid-cols-[auto_1fr]">
                  {run.sha256 && (
                    <>
                      <dt>SHA-256 of the stored file</dt>
                      <dd className="text-foreground font-mono break-all">{run.sha256}</dd>
                    </>
                  )}
                  {m.convexVersion && m.convexVersion !== 'unknown' && (
                    <>
                      <dt>Convex version</dt>
                      <dd className="text-foreground font-mono break-all">{m.convexVersion}</dd>
                    </>
                  )}
                </dl>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function Tile({ value, label, icon: Icon }: { value: string; label: string; icon?: typeof Lock }) {
  return (
    <div className="rounded-lg border p-4">
      <div className="flex items-center gap-2 text-xl font-semibold tabular-nums">
        {value}
        {Icon && <Icon className="text-muted-foreground size-4" aria-hidden />}
      </div>
      <div className="text-muted-foreground mt-0.5 text-xs">{label}</div>
    </div>
  )
}

// ── Tables ───────────────────────────────────────────────────

function TablesTab({ run, data, archive, source }: { run: RunView; data: Contents; archive: Archive; source: string | null }) {
  const m = data.manifest!
  const prev = data.previous?.manifest
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    setQuery('')
    setShowAll(false)
    setOpen(null)
  }, [run.id])

  const prevRows = useMemo(() => new Map(prev?.tables.map((t) => [t.name, t.rows])), [prev])
  const removed = prev?.tables.filter((t) => !m.tables.some((x) => x.name === t.name)) ?? []
  // Changed/new tables lead; unchanged ones (same row count as the previous backup) sit behind
  // "All tables" so a wide schema doesn't bury what actually moved.
  const changed = m.tables.filter((t) => !prev || prevRows.get(t.name) !== t.rows)
  const q = query.trim().toLowerCase()
  const visible = (showAll || !prev || q ? m.tables : changed).filter((t) => !q || t.name.toLowerCase().includes(q))
  const biggest = Math.max(1, ...m.tables.map((t) => t.bytes))
  const columns = prev ? 5 : 4

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a table…" className="pl-8" aria-label="Find a table" />
        </div>
        {prev && (
          <div className="bg-muted flex rounded-lg p-[3px] text-sm">
            {([[false, `Changed ${changed.length + removed.length}`], [true, `All tables ${m.tables.length}`]] as const).map(([all, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={showAll === all}
                onClick={() => setShowAll(all)}
                className={cn('rounded-md px-2.5 py-0.5 font-medium', showAll === all ? 'bg-background text-foreground shadow-sm dark:bg-input/30' : 'text-muted-foreground hover:text-foreground')}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <span className="text-muted-foreground text-xs sm:ml-auto">
          {data.previous ? `Change is measured against the backup of ${formatDate(data.previous.started_at)}.` : 'No earlier backup with contents to compare with.'}
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Table</TableHead>
              <TableHead className="text-right">Documents</TableHead>
              {prev && <TableHead className="text-right">Change</TableHead>}
              <TableHead className="w-[28%] min-w-40">Size</TableHead>
              <TableHead className="w-28 pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={columns} className="text-muted-foreground py-8 text-center text-sm">
                  {q ? `No table matches “${query}”.` : 'Nothing changed since the previous backup.'}
                </TableCell>
              </TableRow>
            )}
            {visible.map((t) => (
              <Fragment key={t.name}>
                <TableRow className={cn(open === t.name && 'bg-muted/40')}>
                  <TableCell className="pl-4 font-mono text-xs break-all whitespace-normal">{t.name}</TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">{t.rows.toLocaleString()}</TableCell>
                  {prev && <TableCell className="text-right"><Delta now={t.rows} before={prevRows.get(t.name)} /></TableCell>}
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <div className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full" aria-hidden>
                        <div className="bg-chart-1/70 h-full rounded-full" style={{ width: `${Math.max(1, (t.bytes / biggest) * 100)}%` }} />
                      </div>
                      <span className="text-muted-foreground w-16 shrink-0 text-right font-mono text-xs tabular-nums">{formatBytes(t.bytes)}</span>
                    </div>
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    {t.rows > 0 && (
                      <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" aria-expanded={open === t.name} onClick={() => setOpen((o) => (o === t.name ? null : t.name))}>
                        Documents <ChevronDown className={cn('size-3.5 transition-transform', open === t.name && 'rotate-180')} />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
                {open === t.name && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={columns} className="bg-muted/30 p-4 whitespace-normal">
                      {archive.status.state === 'ready' ? (
                        <Documents runId={run.id} table={t.name} total={t.rows} onClosed={archive.closed} />
                      ) : (
                        <ArchiveGate archive={archive} run={run} source={source} what={`read documents from ${t.name}`} />
                      )}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
            {!q &&
              removed.map((t) => (
                <TableRow key={`removed-${t.name}`} className="text-muted-foreground">
                  <TableCell className="pl-4 font-mono text-xs line-through">{t.name}</TableCell>
                  <TableCell className="text-right font-mono text-xs line-through">{t.rows.toLocaleString()}</TableCell>
                  <TableCell className="text-right"><Badge variant="outline" className="text-warning">removed</Badge></TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>
      {prev && !showAll && !q && m.tables.length > changed.length && (
        <p className="text-muted-foreground text-xs">
          {m.tables.length - changed.length} table{m.tables.length - changed.length === 1 ? '' : 's'} with the same document count as before {m.tables.length - changed.length === 1 ? 'is' : 'are'} hidden.{' '}
          <button type="button" className="text-foreground font-medium underline-offset-2 hover:underline" onClick={() => setShowAll(true)}>
            Show all tables
          </button>
        </p>
      )}
    </div>
  )
}

function pretty(json: string) {
  try {
    return JSON.stringify(JSON.parse(json), null, 2)
  } catch {
    return json
  }
}

/** The first documents of one table, read straight from the archive's `documents.jsonl`. */
function Documents({ runId, table, total, onClosed }: { runId: string; table: string; total: number; onClosed: () => void }) {
  const load = useServerFn(getRunDocuments)
  const [docs, setDocs] = useState<{ json: string; truncated: boolean }[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const seq = useRef(0)
  async function page(offset: number) {
    const mine = ++seq.current
    setBusy(true)
    setError(null)
    try {
      const r = await load({ data: { id: runId, table, offset } })
      if (mine !== seq.current) return
      setDocs((d) => (offset === 0 ? r.docs : [...d, ...r.docs]))
      setMore(r.more)
    } catch (err) {
      if (mine !== seq.current) return
      if (isArchiveClosed(err)) return onClosed()
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }
  useEffect(() => {
    setDocs([])
    void page(0)
  }, [runId, table])

  if (busy && docs.length === 0) return <div className="space-y-2">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">
        Showing {docs.length.toLocaleString()} of {total.toLocaleString()} documents, in the order they were exported.
      </p>
      <div className="grid gap-2 xl:grid-cols-2">
        {docs.map((d, i) => (
          <pre key={i} className="bg-background max-h-72 overflow-auto rounded-md border p-3 font-mono text-[11px] leading-relaxed">
            {pretty(d.json)}
            {d.truncated && <span className="text-warning">{'\n'}… document cut off here (very large)</span>}
          </pre>
        ))}
      </div>
      {error && <p className="text-danger text-sm">{error}</p>}
      {(more || error) && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => page(docs.length)}>
          {busy ? 'Loading…' : error ? 'Try again' : 'Load 20 more'}
        </Button>
      )}
    </div>
  )
}

// ── Files ────────────────────────────────────────────────────

const GROUPS: { id: FileGroup | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'image', label: 'Images' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'document', label: 'Documents' },
  { id: 'other', label: 'Other' },
]

const groupOf = (type: string): FileGroup =>
  type.startsWith('image/')
    ? 'image'
    : type.startsWith('video/')
      ? 'video'
      : type.startsWith('audio/')
        ? 'audio'
        : type === 'application/pdf' || type.startsWith('text/') || /json|xml|word|sheet|excel|presentation|msword/.test(type)
          ? 'document'
          : 'other'

const GROUP_ICON: Record<FileGroup, typeof FileIcon> = { image: ImageIcon, video: Film, audio: Music, document: FileText, other: FileIcon }
const THUMBABLE = /^image\/(png|jpeg|gif|webp|avif|tiff)$/
const TEXT_LIKE = /^(text\/|application\/(json|xml|x-ndjson))/

const fileUrl = (runId: string, f: ArchiveFile, extra = '') => `/api/run-file?run=${encodeURIComponent(runId)}&file=${encodeURIComponent(f.entry)}${extra}`
const TYPE_LABEL: Record<string, string> = { 'text/plain': 'TXT', 'audio/mpeg': 'MP3', 'application/octet-stream': 'FILE', 'video/quicktime': 'MOV', 'image/svg+xml': 'SVG' }
const shortType = (type: string) => {
  const base = type.split(';')[0].trim().toLowerCase()
  return TYPE_LABEL[base] ?? base.split('/').pop()!.split('+')[0].replace(/^(x-|vnd\.)/, '').toUpperCase().slice(0, 8)
}

type Page = Awaited<ReturnType<typeof getRunFiles>>

function FilesTab({ runId, onClosed }: { runId: string; onClosed: () => void }) {
  const load = useServerFn(getRunFiles)
  const [group, setGroup] = useState<FileGroup | 'all'>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<Page | null>(null)
  const [items, setItems] = useState<ArchiveFile[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)

  const seq = useRef(0)
  const [failedAt, setFailedAt] = useState(0)
  async function fetchPage(offset: number) {
    // Only the newest request may land: a slow answer for an older filter must not overwrite or extend the list.
    const mine = ++seq.current
    setBusy(true)
    setError(null)
    try {
      const r = await load({ data: { id: runId, group: group === 'all' ? undefined : group, query: query || undefined, offset, limit: 60 } })
      if (mine !== seq.current) return
      setPage(r)
      setItems((old) => (offset === 0 ? r.items : [...old, ...r.items]))
    } catch (err) {
      if (mine !== seq.current) return
      if (isArchiveClosed(err)) return onClosed()
      setFailedAt(offset)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }
  useEffect(() => {
    // Typing in the search box shouldn't fire a request per keystroke.
    const t = setTimeout(() => void fetchPage(0), query ? 250 : 0)
    return () => clearTimeout(t)
  }, [runId, group, query])

  return (
    <div className="space-y-3">
      {error && (
        <div className="flex flex-wrap items-center gap-3">
          <Note>{error}</Note>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => fetchPage(failedAt)}>Try again</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {GROUPS.filter((g) => g.id === 'all' || !page || page.counts[g.id] > 0).map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={group === g.id}
              onClick={() => setGroup(g.id)}
              className={cn(
                'flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                group === g.id ? 'border-ring bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {g.label}
              {page && <span className="font-mono tabular-nums opacity-70">{page.counts[g.id].toLocaleString()}</span>}
            </button>
          ))}
        </div>
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Storage id or type…" className="pl-8" aria-label="Search files" />
        </div>
        {page && (
          <span className="text-muted-foreground font-mono text-xs sm:ml-auto">
            {page.total.toLocaleString()} file{page.total === 1 ? '' : 's'} · {formatBytes(page.bytes)}
          </span>
        )}
      </div>

      {!page ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square w-full" />)}</div>
      ) : items.length === 0 ? (
        <Note>No file matches.</Note>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {items.map((f, i) => (
            <FileTile key={f.entry} runId={runId} file={f} onOpen={() => setViewing(i)} />
          ))}
        </div>
      )}
      {page && items.length < page.total && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => fetchPage(items.length)}>
          {busy ? 'Loading…' : `Show more (${(page.total - items.length).toLocaleString()} left)`}
        </Button>
      )}
      {viewing != null && items[viewing] && (
        <FileViewer
          runId={runId}
          file={items[viewing]}
          position={`${viewing + 1} of ${page?.total.toLocaleString() ?? items.length}`}
          onPrev={viewing > 0 ? () => setViewing(viewing - 1) : undefined}
          onNext={viewing < items.length - 1 ? () => setViewing(viewing + 1) : undefined}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}

function FileTile({ runId, file, onOpen }: { runId: string; file: ArchiveFile; onOpen: () => void }) {
  const group = groupOf(file.contentType)
  const Icon = GROUP_ICON[group]
  const [broken, setBroken] = useState(false)
  const thumb = THUMBABLE.test(file.contentType) && !broken
  return (
    <button type="button" onClick={onOpen} className="group bg-card hover:border-ring overflow-hidden rounded-lg border text-left transition-colors">
      <div className="bg-muted/50 relative flex aspect-square items-center justify-center overflow-hidden">
        {thumb ? (
          <img src={fileUrl(runId, file, '&thumb=1')} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="size-full object-cover" />
        ) : (
          <Icon className="text-muted-foreground size-8" aria-hidden />
        )}
        <span className="bg-background/85 absolute bottom-1.5 left-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium">{shortType(file.contentType)}</span>
      </div>
      <div className="px-2.5 py-2">
        <div className="truncate font-mono text-[11px]" title={file.id}>{file.id}</div>
        <div className="text-muted-foreground font-mono text-[11px] tabular-nums">{formatBytes(file.size)}</div>
      </div>
    </button>
  )
}

function FileViewer({
  runId,
  file,
  position,
  onPrev,
  onNext,
  onClose,
}: {
  runId: string
  file: ArchiveFile
  position: string
  onPrev?: () => void
  onNext?: () => void
  onClose: () => void
}) {
  const type = file.contentType.split(';')[0].trim().toLowerCase()
  const group = groupOf(type)
  const url = fileUrl(runId, file)
  const Icon = GROUP_ICON[group]
  // These are served inline by /api/run-file; anything else comes down as an attachment.
  const opensInTab = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/(mp4|webm|quicktime)|audio\/|application\/pdf|text\/plain)/.test(type)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // In a player the arrows seek, in a field they move the caret — neither should change file.
      if (e.target instanceof HTMLElement && e.target.closest('video, audio, input, textarea, select')) return
      if (e.key === 'ArrowLeft') onPrev?.()
      if (e.key === 'ArrowRight') onNext?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onPrev, onNext])

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[min(72rem,94vw)]">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="bg-muted/40 relative flex min-h-64 items-center justify-center lg:min-h-[32rem]">
            {group === 'image' && /^image\/(png|jpeg|gif|webp|avif|bmp)$/.test(type) ? (
              <img key={file.entry} src={url} alt={`Stored file ${file.id}`} className="max-h-[78svh] max-w-full object-contain" />
            ) : group === 'video' ? (
              <video key={file.entry} src={url} controls className="max-h-[78svh] max-w-full" />
            ) : group === 'audio' ? (
              <audio key={file.entry} src={url} controls className="w-4/5" />
            ) : type === 'application/pdf' ? (
              <iframe key={file.entry} src={url} title={`Stored file ${file.id}`} className="h-[78svh] w-full bg-white" />
            ) : TEXT_LIKE.test(type) && file.size <= 512_000 ? (
              <TextPreview key={file.entry} url={`${url}&download=1`} />
            ) : (
              <div className="text-muted-foreground flex flex-col items-center gap-2 p-10 text-center text-sm">
                <Icon className="size-10" aria-hidden />
                <span>No preview for this type — download it to open it.</span>
              </div>
            )}
            {onPrev && (
              <Button size="icon-sm" variant="secondary" className="absolute top-1/2 left-2 -translate-y-1/2" onClick={onPrev} aria-label="Previous file"><ChevronLeft /></Button>
            )}
            {onNext && (
              <Button size="icon-sm" variant="secondary" className="absolute top-1/2 right-2 -translate-y-1/2" onClick={onNext} aria-label="Next file"><ChevronRight /></Button>
            )}
          </div>
          <div className="flex flex-col gap-4 border-t p-5 lg:border-t-0 lg:border-l">
            <DialogHeader className="pr-8">
              <DialogTitle>Stored file</DialogTitle>
              <DialogDescription className="font-mono text-xs">{position}</DialogDescription>
            </DialogHeader>
            <dl className="space-y-3 text-xs">
              <Meta label="Storage id" value={file.id} />
              <Meta label="Type" value={file.contentType} />
              <Meta label="Size" value={`${formatBytes(file.size)} (${file.size.toLocaleString()} bytes)`} />
              {file.createdAt && <Meta label="Uploaded to Convex" value={formatDate(file.createdAt)} />}
              {file.sha256 && <Meta label="SHA-256" value={file.sha256} />}
            </dl>
            <div className="mt-auto flex flex-col gap-2">
              <Button asChild size="sm">
                <a href={`${url}&download=1`}><Download /> Download</a>
              </Button>
              {opensInTab && (
                <Button asChild size="sm" variant="outline">
                  <a href={url} target="_blank" rel="noreferrer"><ExternalLink /> Open in a new tab</a>
                </Button>
              )}
              {group === 'video' && (
                <p className="text-muted-foreground flex gap-1.5 text-xs">
                  <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> If the video won't play here, your browser can't decode its format — download it instead.
                </p>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-mono break-all">{value}</dd>
    </div>
  )
}

function TextPreview({ url }: { url: string }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => alive && setText(t), () => alive && setText('Could not load this file.'))
    return () => {
      alive = false
    }
  }, [url])
  if (text == null) return <Skeleton className="m-6 h-64 w-full" />
  return <pre className="bg-background max-h-[78svh] w-full self-stretch overflow-auto p-4 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">{text}</pre>
}
