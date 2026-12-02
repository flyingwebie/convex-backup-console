import { Link, createFileRoute } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { CalendarClock, Cloud, History, Loader2, Lock, MoreHorizontal, Pencil, Play, Plus, Server, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { Confirm } from '~/components/confirm'
import { PageBody, PageHeader } from '~/components/page'
import { EntityChip, PipelineSteps, StatusDot, entityHref, type DotStatus } from '~/components/viz'
import { useFocusRow } from '~/hooks/use-focus-row'
import { cn } from '~/lib/utils'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '~/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { CRON_PRESETS, describeCron, describeRetention, duration, formatBytes, formatDate, hostOf, PROVIDER_LABEL, timeAgo } from '~/lib/format'
import { activeStageLabel, stepsFromStages } from '~/lib/run-steps'
import { Tooltip, TooltipContent, TooltipTrigger } from '~/components/ui/tooltip'
import { useAction, usePolling } from '~/lib/use-action'
import { useWorkspace } from '~/lib/use-workspace'
import type { Action } from '~/lib/permissions'
import { addJob, deleteJob, getJobs, runJobNow, setJobEnabled, updateJob, type JobView } from '~/server/fns'

const LAST_RUN_DOT: Record<string, DotStatus> = { ok: 'success', partial: 'warning', failed: 'danger' }
const LAST_RUN_WORD: Record<string, string> = { ok: 'Succeeded', partial: 'Partial', failed: 'Failed' }

export const Route = createFileRoute('/_app/jobs')({
  // `?action=new` lets the ⌘K command palette (and the create-bucket wizard's "Done" step) deep-link
  // straight into the "New job" dialog; `?destination=<id>` preselects that destination in the form;
  // `?focus=<id>` (also from the palette's "Jump to" results, via entityHref) scrolls that job's row
  // into view and flashes it — see useFocusRow.
  validateSearch: z.object({ action: z.enum(['new']).optional(), destination: z.string().optional(), focus: z.string().optional() }),
  loader: () => getJobs(),
  component: Jobs,
})

type Data = Awaited<ReturnType<typeof getJobs>>

function Jobs() {
  const data = Route.useLoaderData()
  const { action, destination, focus } = Route.useSearch()
  const [editing, setEditing] = useState<JobView | 'new' | null>(null)
  useEffect(() => {
    if (action === 'new') setEditing('new')
  }, [action])
  const runNow = useServerFn(runJobNow)
  const toggle = useServerFn(setJobEnabled)
  const del = useServerFn(deleteJob)
  const { run, pending } = useAction()
  // A run in flight updates its row every few seconds (live step + elapsed time) until it ends.
  usePolling(data.jobs.some((j) => j.running) || data.instances.some((i) => i.busy))
  const { can: allowed } = useWorkspace()
  const instance = (id: string) => data.instances.find((i) => i.id === id)
  const dest = (id: string) => data.destinations.find((d) => d.id === id)?.name ?? '?'
  const ready = data.instances.length > 0 && data.destinations.length > 0
  const running = data.jobs.filter((j) => j.running).length

  return (
    <>
      <PageHeader
        title="Jobs"
        description="A job backs up one instance to one or more destinations, manually or on a schedule."
        actions={allowed('manage') && <Button disabled={!ready} onClick={() => setEditing('new')}><Plus /> New job</Button>}
      />
      <PageBody>
        {data.jobs.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon"><CalendarClock /></EmptyMedia>
              <EmptyTitle>No backup jobs yet</EmptyTitle>
              <EmptyDescription>
                {ready ? 'Create a job to start backing up an instance.' : 'Add at least one instance and one destination first.'}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {!allowed('manage') ? null : ready ? (
                <Button onClick={() => setEditing('new')}><Plus /> New job</Button>
              ) : (
                <div className="flex gap-2">
                  <Button variant="outline" asChild><Link to="/instances">Instances</Link></Button>
                  <Button variant="outline" asChild><Link to="/destinations">Destinations</Link></Button>
                </div>
              )}
            </EmptyContent>
          </Empty>
        ) : (
          <>
            <Card className="py-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Job</TableHead>
                    <TableHead>Instance</TableHead>
                    <TableHead>Schedule</TableHead>
                    <TableHead>Last run</TableHead>
                    <TableHead>Retention</TableHead>
                    <TableHead>Destinations</TableHead>
                    <TableHead>Active</TableHead>
                    <TableHead className="w-40" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.jobs.map((j) => (
                    <JobRow
                      key={j.id}
                      j={j}
                      inst={instance(j.instance_id)}
                      data={data}
                      dest={dest}
                      focus={focus}
                      allowed={allowed}
                      pending={pending}
                      run={run}
                      toggle={toggle}
                      runNow={runNow}
                      del={del}
                      onEdit={() => setEditing(j)}
                    />
                  ))}
                </TableBody>
              </Table>
            </Card>
            <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>{data.jobs.length} job{data.jobs.length === 1 ? '' : 's'}, {data.jobs.filter((j) => j.enabled).length} active</span>
              {running > 0 && (
                <span className="text-foreground flex items-center gap-1.5">
                  <StatusDot status="running" size="sm" /> {running} running now — this page refreshes by itself
                </span>
              )}
            </div>
          </>
        )}
      </PageBody>
      <JobDialog data={data} job={editing} presetDestinationId={destination} onClose={() => setEditing(null)} />
    </>
  )
}

/** One row of the jobs table, split out so `useFocusRow` (called here, not inside the `.map()` in
 * `Jobs`) keeps a stable hook-call count across renders even as the job list's length changes. */
function JobRow({
  j,
  inst,
  data,
  dest,
  focus,
  allowed,
  pending,
  run,
  toggle,
  runNow,
  del,
  onEdit,
}: {
  j: Data['jobs'][number]
  inst: Data['instances'][number] | undefined
  data: Data
  dest: (id: string) => string
  focus: string | undefined
  allowed: (action: Action) => boolean
  pending: boolean
  run: ReturnType<typeof useAction>['run']
  toggle: ReturnType<typeof useServerFn<typeof setJobEnabled>>
  runNow: ReturnType<typeof useServerFn<typeof runJobNow>>
  del: ReturnType<typeof useServerFn<typeof deleteJob>>
  onEdit: () => void
}) {
  const { ref, highlight } = useFocusRow<HTMLTableRowElement>(j.id, focus)
  const live = j.running
  const last = j.last_run
  return (
    <TableRow
      ref={ref}
      className={cn(live && 'bg-running-muted/40 hover:bg-running-muted/50', highlight && 'bg-primary/10 ring-2 ring-inset ring-primary/50 transition-colors duration-700')}
    >
      <TableCell className="pl-4">
        <div className="flex items-center gap-2 font-medium">
          {live && <StatusDot status="running" label="Running" />}
          {j.name}
          {j.encrypt && <Lock className="text-muted-foreground size-3.5" aria-label="Encrypted" />}
        </div>
        <div className="text-muted-foreground text-xs">{j.include_storage ? 'Database + file storage' : 'Database only'}</div>
      </TableCell>
      <TableCell>
        {inst ? (
          <div className="flex max-w-64 flex-col items-start gap-1">
            <EntityChip kind="instance" name={inst.name} {...entityHref('instance', inst.id)} size="sm" />
            {/* Which server this is: self-hosted or Convex Cloud, and its address. */}
            <div className="text-muted-foreground flex max-w-full items-center gap-1 text-xs">
              {inst.kind === 'cloud' ? <Cloud className="size-3 shrink-0" aria-hidden /> : <Server className="size-3 shrink-0" aria-hidden />}
              <span className="shrink-0">{inst.kind === 'cloud' ? `Cloud${inst.deployment_type ? ` · ${inst.deployment_type}` : ''}` : 'Self-hosted'}</span>
              <span aria-hidden>·</span>
              <a href={inst.url} target="_blank" rel="noreferrer" className="hover:text-foreground truncate font-mono hover:underline" title={inst.url}>
                {hostOf(inst.url)}
              </a>
            </div>
          </div>
        ) : (
          <span className="text-muted-foreground text-xs">Deleted instance</span>
        )}
      </TableCell>
      <TableCell>
        <div className={j.cron ? 'text-sm' : 'text-muted-foreground text-sm'}>{describeCron(j.cron)}</div>
        {j.cron && (
          <div className="text-muted-foreground mt-0.5 text-xs">{j.next_run ? `Next run ${timeAgo(j.next_run)}` : 'Paused — no run scheduled'}</div>
        )}
      </TableCell>
      <TableCell>
        {live ? (
          <div className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Loader2 className="text-running size-3.5 animate-spin" aria-hidden />
              {activeStageLabel(live.stages)}…
            </span>
            <div className="flex items-center gap-2">
              {live.stages?.length ? <PipelineSteps steps={stepsFromStages(live.stages)} compact /> : null}
              <span className="text-muted-foreground font-mono text-xs tabular-nums" suppressHydrationWarning>{duration(live.started_at, Date.now())}</span>
            </div>
          </div>
        ) : last ? (
          <Link to="/runs" search={{ job: j.id }} className="group flex flex-col gap-0.5">
            <span className={cn('flex items-center gap-1.5 text-sm', last.status === 'failed' && 'text-danger font-medium')}>
              <StatusDot status={LAST_RUN_DOT[last.status] ?? 'neutral'} size="sm" />
              <Tooltip>
                <TooltipTrigger asChild><span className="group-hover:underline">{LAST_RUN_WORD[last.status] ?? last.status} {timeAgo(last.started_at)}</span></TooltipTrigger>
                <TooltipContent>{formatDate(last.started_at)}</TooltipContent>
              </Tooltip>
            </span>
            <span className="text-muted-foreground font-mono text-xs">
              {[duration(last.started_at, last.finished_at), last.bytes != null && formatBytes(last.bytes)].filter(Boolean).join(' · ') || '—'}
            </span>
          </Link>
        ) : (
          <span className="text-muted-foreground text-sm">Never ran</span>
        )}
      </TableCell>
      <TableCell className="text-sm">{describeRetention(j)}</TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-1">
          {j.destination_ids.map((d) => {
            const full = data.destinations.find((dd) => dd.id === d)
            return (
              <EntityChip
                key={d}
                kind="destination"
                name={full?.name ?? dest(d)}
                meta={full ? PROVIDER_LABEL[full.provider] : undefined}
                {...(full ? entityHref('destination', full.id) : {})}
                size="sm"
                className={!full ? 'border-danger/40 text-danger' : undefined}
              />
            )
          })}
        </div>
      </TableCell>
      <TableCell>
        <Switch
          checked={j.enabled}
          disabled={!j.cron || !allowed('manage')}
          aria-label="Schedule active"
          onCheckedChange={(enabled) => run(() => toggle({ data: { id: j.id, enabled } }), { success: enabled ? 'Schedule resumed' : 'Schedule paused' })}
        />
      </TableCell>
      <TableCell className="pr-4 text-right">
        <div className="flex justify-end gap-1">
          {allowed('run') && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending || Boolean(live) || inst?.busy}
              title={!live && inst?.busy ? `Another backup of ${inst.name} is running` : undefined}
              onClick={() => run(() => runNow({ data: { id: j.id } }), { success: `${j.name} started` })}
            >
              {live ? <><Loader2 className="animate-spin" /> Running</> : <><Play /> Run</>}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Actions"><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {allowed('manage') && <DropdownMenuItem onClick={onEdit}><Pencil /> Edit</DropdownMenuItem>}
              <DropdownMenuItem asChild>
                <Link to="/runs" search={{ job: j.id }}><History /> Run history</Link>
              </DropdownMenuItem>
              {allowed('manage') && (
                <>
                  <DropdownMenuSeparator />
                  <Confirm
                    trigger={<DropdownMenuItem variant="destructive" onSelect={(e) => e.preventDefault()}><Trash2 /> Move to trash</DropdownMenuItem>}
                    title={`Delete ${j.name}?`}
                    description="The schedule stops and the job moves to the Trash. Its backups stay restorable from Runs."
                    action="Move to trash"
                    onConfirm={() => run(() => del({ data: { id: j.id } }), { success: 'Job moved to trash' })}
                  />
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  )
}


function JobDialog({
  data,
  job,
  presetDestinationId,
  onClose,
}: {
  data: Data
  job: JobView | 'new' | null
  presetDestinationId?: string
  onClose: () => void
}) {
  if (job === null) return null
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <JobForm data={data} job={job === 'new' ? null : job} presetDestinationId={job === 'new' ? presetDestinationId : undefined} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}

function JobForm({
  data,
  job,
  presetDestinationId,
  onClose,
}: {
  data: Data
  job: JobView | null
  presetDestinationId?: string
  onClose: () => void
}) {
  const add = useServerFn(addJob)
  const update = useServerFn(updateJob)
  const { run, pending } = useAction()
  const n = (v: number | null | undefined) => (v ? String(v) : '')
  const d = data.defaults
  const RECOMMENDED = { keepLast: n(d.keepLast), keepDaily: n(d.keepDaily), keepWeekly: n(d.keepWeekly), keepMonthly: n(d.keepMonthly) }
  const [name, setName] = useState(job?.name ?? 'Daily backup')
  const [instanceId, setInstanceId] = useState(job?.instance_id ?? data.instances[0]?.id ?? '')
  const [destinationIds, setDestinationIds] = useState<string[]>(
    job?.destination_ids ??
      (presetDestinationId && data.destinations.some((dd) => dd.id === presetDestinationId)
        ? [presetDestinationId]
        : data.destinations.map((dd) => dd.id).slice(0, 1)),
  )
  const [preset, setPreset] = useState(job ? (job.cron ? (CRON_PRESETS.some(([c]) => c === job.cron) ? job.cron : 'custom') : 'manual') : '0 3 * * *')
  const [customCron, setCustomCron] = useState(job?.cron ?? '')
  const [keepVals, setKeep] = useState(
    job ? { keepLast: n(job.keep_last), keepDaily: n(job.keep_daily), keepWeekly: n(job.keep_weekly), keepMonthly: n(job.keep_monthly) } : RECOMMENDED,
  )
  const [includeStorage, setIncludeStorage] = useState(job?.include_storage ?? d.includeStorage)
  const [encrypt, setEncrypt] = useState(job?.encrypt ?? (data.encryption && d.encrypt))
  const num = (v: string) => (v ? Number(v) : null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const payload = {
      name,
      instanceId,
      destinationIds,
      includeStorage,
      encrypt,
      cron: preset === 'manual' ? '' : preset === 'custom' ? customCron : preset,
      keepLast: num(keepVals.keepLast),
      keepDaily: num(keepVals.keepDaily),
      keepWeekly: num(keepVals.keepWeekly),
      keepMonthly: num(keepVals.keepMonthly),
    }
    const ok = job
      ? await run(() => update({ data: { id: job.id, ...payload } }).then(() => true), { success: 'Job saved' })
      : await run(() => add({ data: payload }), { success: 'Job created' })
    if (ok) onClose()
  }

  return (
    <form onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{job ? `Edit ${job.name}` : 'New backup job'}</DialogTitle>
        <DialogDescription>Each run exports the instance, then uploads the archive to every selected destination.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="py-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="job-name">Name</FieldLabel>
            <Input id="job-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field>
            <FieldLabel>Instance</FieldLabel>
            <Select value={instanceId} onValueChange={setInstanceId}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {data.instances.map((i) => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <FieldSet>
          <div className="flex items-baseline justify-between">
            <FieldLegend variant="label">Destinations</FieldLegend>
            <span className="text-muted-foreground text-xs">{destinationIds.length} of {data.destinations.length} selected</span>
          </div>
          <FieldDescription>Each run uploads a copy to every selected destination.</FieldDescription>
          <div className="divide-border overflow-hidden rounded-md border">
            {data.destinations.map((d, i) => (
              <label
                key={d.id}
                htmlFor={`dest-${d.id}`}
                className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 ${i > 0 ? 'border-t' : ''} ${destinationIds.includes(d.id) ? 'bg-accent/50' : ''}`}
              >
                <Checkbox
                  id={`dest-${d.id}`}
                  checked={destinationIds.includes(d.id)}
                  onCheckedChange={(v) => setDestinationIds((ids) => (v ? [...ids, d.id] : ids.filter((x) => x !== d.id)))}
                />
                <EntityChip kind="destination" name={d.name} meta={PROVIDER_LABEL[d.provider]} size="sm" className="border-transparent bg-transparent px-0" />
                <span className="text-muted-foreground ml-auto truncate font-mono text-xs">{d.summary}</span>
              </label>
            ))}
          </div>
        </FieldSet>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel>Schedule</FieldLabel>
            <Select value={preset} onValueChange={setPreset}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Manual only</SelectItem>
                {CRON_PRESETS.map(([cron, label]) => <SelectItem key={cron} value={cron}>{label}</SelectItem>)}
                <SelectItem value="custom">Custom cron…</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {preset === 'custom' && (
            <Field>
              <FieldLabel htmlFor="cron">Cron expression ({data.timezone})</FieldLabel>
              <Input id="cron" value={customCron} onChange={(e) => setCustomCron(e.target.value)} placeholder="30 2 * * 1-5" className="font-mono" required />
            </Field>
          )}
        </div>

        <FieldSet>
          <div className="flex items-center justify-between">
            <FieldLegend variant="label">Retention (per destination)</FieldLegend>
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setKeep(RECOMMENDED)}>
              Use workspace defaults
            </Button>
          </div>
          <FieldDescription>
            Daily / weekly / monthly keep the newest backup of each of the last N days, weeks or months. Empty = no limit. All empty keeps everything.
          </FieldDescription>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                ['keepLast', 'Latest'],
                ['keepDaily', 'Daily'],
                ['keepWeekly', 'Weekly'],
                ['keepMonthly', 'Monthly'],
              ] as const
            ).map(([k, label]) => (
              <Field key={k}>
                <FieldLabel htmlFor={k}>{label}</FieldLabel>
                <Input id={k} type="number" min={1} value={keepVals[k]} onChange={(e) => setKeep((s) => ({ ...s, [k]: e.target.value }))} placeholder="—" />
              </Field>
            ))}
          </div>
        </FieldSet>

        <Field orientation="horizontal" className="rounded-md border p-3">
          <FieldContent>
            <FieldLabel htmlFor="encrypt">Encrypt archives (age)</FieldLabel>
            <FieldDescription>
              {data.encryption ? 'Archives are encrypted before upload; the console decrypts them for restore and download.' : (
                <>Create an encryption key in <Link to="/workspace" className="underline">Workspace settings</Link> first.</>
              )}
            </FieldDescription>
          </FieldContent>
          <Switch id="encrypt" checked={encrypt} disabled={!data.encryption} onCheckedChange={setEncrypt} />
        </Field>
        <Field orientation="horizontal" className="rounded-md border p-3">
          <FieldContent>
            <FieldLabel htmlFor="storage">Include file storage</FieldLabel>
            <FieldDescription>Back up files stored with <code>ctx.storage</code>, not just documents.</FieldDescription>
          </FieldContent>
          <Switch id="storage" checked={includeStorage} onCheckedChange={setIncludeStorage} />
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={pending || destinationIds.length === 0}>{job ? 'Save job' : 'Create job'}</Button>
      </DialogFooter>
    </form>
  )
}
