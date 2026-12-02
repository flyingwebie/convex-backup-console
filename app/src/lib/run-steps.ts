import type { PipelineStepItem } from '~/components/viz'
import type { RunView } from '~/server/fns'
import { stageDuration } from './format'

type Stages = NonNullable<RunView['stages']>

const STAGE_LABELS: Record<string, string> = { export: 'Export', compress: 'Compress', encrypt: 'Encrypt', upload: 'Upload', verify: 'Verify' }
const STAGE_ORDER = ['export', 'compress', 'encrypt', 'upload', 'verify'] as const

/** What a running backup is doing right now, as a verb: "Exporting", "Uploading"… */
const STAGE_VERB: Record<string, string> = { export: 'Exporting', compress: 'Compressing', encrypt: 'Encrypting', upload: 'Uploading', verify: 'Verifying' }

export function activeStageLabel(stages: Stages | null | undefined) {
  const active = stages?.find((s) => s.status === 'active')
  // Between stages (checksumming before the upload, say) nothing is active, but it has long since started.
  return active ? STAGE_VERB[active.id] : stages?.length ? 'Working' : 'Starting'
}

/** Real per-stage timings recorded by backup.server.ts (`runs.stages`), with real durations ("12.4s"). */
export function stepsFromStages(stages: Stages): PipelineStepItem[] {
  return STAGE_ORDER.map((id) => {
    const s = stages.find((x) => x.id === id)
    if (!s) return { id, label: STAGE_LABELS[id], status: 'pending' as const }
    const detail = s.status === 'failed' || s.status === 'skipped' ? s.detail : (stageDuration(s.startedAt, s.endedAt) ?? undefined)
    return { id, label: STAGE_LABELS[id], status: s.status, detail }
  })
}

/**
 * Honest run → PipelineStep mapping (DESIGN.md §5.4/§5.6: "map existing run statuses to pipeline
 * states honestly, don't fake timings"). Runs made since per-stage tracking shipped carry real
 * timings in `r.stages` (including a live active step while the run is in progress and a real
 * Verify stage). Older runs have `stages: null`; for those we fall back to deriving status only
 * from what was persisted before: overall run status, whether the archive was encrypted, and each
 * destination's own copy status — never a faked duration.
 */
export function deriveRunSteps(r: RunView): PipelineStepItem[] {
  if (r.stages?.length) return stepsFromStages(r.stages)

  const copies = r.copies.filter((c) => !c.deleted)
  const anyUploadFailed = copies.some((c) => c.status === 'failed')
  const allUploadOk = copies.length > 0 && copies.every((c) => c.status === 'ok')

  if (r.status === 'running') {
    return [
      { id: 'export', label: 'Export', status: 'done' },
      { id: 'compress', label: 'Compress', status: 'done' },
      { id: 'encrypt', label: 'Encrypt', status: r.encrypted ? 'done' : 'skipped' },
      { id: 'upload', label: 'Upload', status: 'active' },
      { id: 'verify', label: 'Verify', status: 'pending' },
    ]
  }
  if (r.status === 'failed' && r.bytes == null) {
    // Failed before an archive was produced — the earliest stage is the honest place to put it.
    return [
      { id: 'export', label: 'Export', status: 'failed', detail: r.error ?? undefined },
      { id: 'compress', label: 'Compress', status: 'pending' },
      { id: 'encrypt', label: 'Encrypt', status: 'pending' },
      { id: 'upload', label: 'Upload', status: 'pending' },
      { id: 'verify', label: 'Verify', status: 'pending' },
    ]
  }
  if (r.status === 'failed' && r.encrypted === false && /encrypt|key/i.test(r.error ?? '')) {
    return [
      { id: 'export', label: 'Export', status: 'done' },
      { id: 'compress', label: 'Compress', status: 'done' },
      { id: 'encrypt', label: 'Encrypt', status: 'failed', detail: r.error ?? undefined },
      { id: 'upload', label: 'Upload', status: 'pending' },
      { id: 'verify', label: 'Verify', status: 'pending' },
    ]
  }
  return [
    { id: 'export', label: 'Export', status: 'done' },
    { id: 'compress', label: 'Compress', status: 'done' },
    { id: 'encrypt', label: 'Encrypt', status: r.encrypted ? 'done' : 'skipped' },
    {
      id: 'upload',
      label: 'Upload',
      status: copies.length === 0 ? (r.status === 'failed' ? 'failed' : 'skipped') : anyUploadFailed ? (allUploadOk ? 'done' : 'failed') : 'done',
      detail: anyUploadFailed ? (copies.find((c) => c.status === 'failed')?.error ?? undefined) : undefined,
    },
    { id: 'verify', label: 'Verify', status: 'skipped', detail: 'not recorded for this backup' },
  ]
}
