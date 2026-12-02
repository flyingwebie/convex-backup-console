export function formatBytes(n: number | null | undefined) {
  if (n == null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(i && v < 10 ? 1 : 0)} ${units[i]}`
}

export function formatDate(ts: number | null | undefined) {
  if (!ts) return '—'
  return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function timeAgo(ts: number | null | undefined) {
  if (!ts) return 'never'
  const diff = Date.now() - ts
  const future = diff < 0
  const s = Math.abs(diff) / 1000
  const [v, unit] =
    s < 60 ? [s, 'second'] : s < 3600 ? [s / 60, 'minute'] : s < 86400 ? [s / 3600, 'hour'] : [s / 86400, 'day']
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round(future ? v : -v), unit as Intl.RelativeTimeFormatUnit)
}

export function duration(start: number, end: number | null) {
  if (!end) return null
  const s = Math.round((end - start) / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** Mono step-duration label, e.g. "12.4s" or "1m 05s" — one decimal under a minute, since pipeline stages are often sub-minute. */
export function stageDuration(start: number, end: number | null | undefined) {
  if (end == null) return null
  const s = (end - start) / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const whole = Math.round(s)
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`
}

const PRESETS: Record<string, string> = {
  '0 * * * *': 'Every hour',
  '0 */6 * * *': 'Every 6 hours',
  '0 */12 * * *': 'Every 12 hours',
  '0 3 * * *': 'Daily at 03:00',
  '0 3 * * 0': 'Weekly, Sunday 03:00',
  '0 3 1 * *': 'Monthly, 1st at 03:00',
}
export const CRON_PRESETS = Object.entries(PRESETS)

export function describeCron(cron: string | null) {
  if (!cron) return 'Manual only'
  return PRESETS[cron] ?? cronInWords(cron) ?? cron
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Plain words for the common cron shapes (a fixed time, daily / weekly / monthly); `null` for anything else. */
function cronInWords(cron: string) {
  const [min, hour, dom, month, dow, ...rest] = cron.trim().split(/\s+/)
  if (rest.length || month !== '*' || !/^\d+$/.test(min ?? '')) return null
  const everyHours = /^\*\/(\d+)$/.exec(hour ?? '')
  if (everyHours && min === '0' && dom === '*' && dow === '*' && Number(everyHours[1]) > 0 && 24 % Number(everyHours[1]) === 0) return `Every ${everyHours[1]} hours`
  if (!/^\d+$/.test(hour ?? '')) return null
  const at = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`
  if (dom === '*' && dow === '*') return `Daily at ${at}`
  if (dom === '*' && /^[0-7]$/.test(dow)) return `Weekly, ${WEEKDAYS[Number(dow) % 7]} ${at}`
  if (dow === '*' && /^\d+$/.test(dom)) {
    const n = Number(dom)
    const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'
    return `Monthly, ${n}${suffix} at ${at}`
  }
  return null
}

export function describeRetention(j: { keep_last: number | null; keep_daily: number | null; keep_weekly: number | null; keep_monthly: number | null }) {
  const parts = [
    j.keep_last && `last ${j.keep_last}`,
    j.keep_daily && `${j.keep_daily} daily`,
    j.keep_weekly && `${j.keep_weekly} weekly`,
    j.keep_monthly && `${j.keep_monthly} monthly`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Keep all'
}

type PurgePolicy = { purge_remote: boolean; purge_local: boolean; purge_remote_days: number; purge_local_days: number }

/** One-line description of the workspace deletion policy for backup files. */
export function purgeSummary(p: PurgePolicy, subject = 'Their') {
  const when = (days: number) => (days === 0 ? 'when purged' : `${days} day${days === 1 ? '' : 's'} after the purge`)
  if (p.purge_remote && p.purge_local) {
    return p.purge_remote_days === p.purge_local_days
      ? `${subject} backup files are deleted from remote and local storage ${when(p.purge_remote_days)}.`
      : `${subject} backup files are deleted from remote storage ${when(p.purge_remote_days)} and from local storage ${when(p.purge_local_days)}.`
  }
  if (p.purge_remote) return `${subject} backup files are deleted from remote storage ${when(p.purge_remote_days)}; local copies are kept.`
  if (p.purge_local) return `${subject} backup files are deleted from local storage ${when(p.purge_local_days)}; remote copies are kept.`
  return `${subject} backup files are kept in remote and local storage.`
}

/** Short mono provider label for a destination's kind badge (EntityChip `meta`), e.g. `R2`, `S3`. */
export const PROVIDER_LABEL: Record<string, string> = {
  r2: 'R2',
  aws: 'S3',
  s3: 'S3',
  b2: 'B2',
  wasabi: 'Wasabi',
  local: 'Local',
}

/** Full provider name for places with room for it (topology nodes, restore details). */
export const PROVIDER_NAME: Record<string, string> = {
  r2: 'Cloudflare R2',
  aws: 'Amazon S3',
  s3: 'S3-compatible',
  b2: 'Backblaze B2',
  wasabi: 'Wasabi',
  local: 'Local disk',
}

/** Host (and path, if any) of a URL without the scheme — how an instance is recognised at a glance. */
export function hostOf(url: string | null | undefined) {
  return url ? url.replace(/^https?:\/\//, '').replace(/\/+$/, '') : ''
}
