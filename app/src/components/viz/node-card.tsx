import { forwardRef } from 'react'
import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { cn } from '~/lib/utils'
import { ENTITY_ICON, ENTITY_TINT, type EntityKind } from './entity-kind'
import { StatusDot, type DotStatus } from './status-dot'

/**
 * NodeCard (DESIGN.md §5.1) — a small, fixed-size (~180×72px) card representing one entity inside
 * a diagram (TopologyMap, restore lineage view). Entity-kind icon in a tinted square, entity name
 * (truncated), one secondary mono line (URL host, bucket/region, or "3 jobs"), and a StatusDot in
 * the top-right corner. 1px border at rest, `--ring` on hover; links to the entity's page via an
 * absolutely-positioned overlay anchor so the outer `div` (and its ref) stays the stable
 * measurement box a diagram's ResizeObserver reads.
 *
 * Forwards its ref so a measuring parent (TopologyMap) can read this node's DOM rect for drawing
 * edges — pass `id` too so the parent can key off it (`data-node-id`).
 *
 * ```tsx
 * <NodeCard kind="destination" title="prod-eu-backups" subtitle="r2 · eu" status="success" to="/destinations" />
 *
 * // Lineage pair (NodeCard + Edge in a straight 2-node line, DESIGN.md §5.5 "lg" chip case):
 * <div className="flex items-center gap-3">
 *   <NodeCard kind="run" title="Backup 4f82" subtitle="2026-11-05 03:00" to="/runs" />
 *   <ArrowRight className="text-muted-foreground shrink-0" />
 *   <NodeCard kind="instance" title="prod-eu" subtitle="prod-eu.example.com" to="/instances" />
 * </div>
 * ```
 */
export type NodeTag = { label: string; icon?: LucideIcon; tone?: 'neutral' | 'warning' | 'running' | 'info' }

const TAG_TONE: Record<NonNullable<NodeTag['tone']>, string> = {
  neutral: 'bg-muted text-muted-foreground',
  warning: 'bg-warning-muted text-foreground',
  running: 'bg-running-muted text-foreground',
  info: 'bg-info-muted text-foreground',
}

export const NodeCard = forwardRef<
  HTMLDivElement,
  {
    kind: EntityKind
    title: string
    subtitle?: string
    status?: DotStatus
    to?: string
    /** Search params for the link, e.g. `entityHref(kind, id).search` to land on this entity's row. */
    search?: Record<string, string>
    id?: string
    className?: string
    /** Small labelled pills under the subtitle that say what this node *is* — "Self-hosted",
     * "Cloud · prod", "Paused", "Cloudflare R2" — so a diagram reads without opening the entity. */
    tags?: NodeTag[]
    /** Set false when the subtitle is a sentence ("Daily at 03:00") rather than a data value. */
    subtitleMono?: boolean
  }
>(function NodeCard({ kind, title, subtitle, status, to, search, id, className, tags, subtitleMono = true }, ref) {
  const Icon = ENTITY_ICON[kind]
  const tint = ENTITY_TINT[kind]

  return (
    <div
      ref={ref}
      id={id}
      data-node-id={id}
      className={cn(
        'relative flex w-[180px] shrink-0 items-center gap-2.5 rounded-lg border border-border bg-card p-3',
        tags?.length ? 'min-h-[72px]' : 'h-[72px]',
        to && 'transition-colors hover:border-ring',
        className,
      )}
    >
      {to && (
        <Link to={to} search={search as never} className="absolute inset-0 rounded-lg" aria-label={title}>
          <span className="sr-only">{title}</span>
        </Link>
      )}
      {status && <StatusDot status={status} className="absolute top-2 right-2" />}
      <div className={cn('flex size-8 shrink-0 items-center justify-center rounded-md', tint.bg, tint.fg)}>
        <Icon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate pr-3 text-sm font-medium" title={title}>{title}</div>
        {subtitle && <div className={cn('text-muted-foreground truncate text-xs', subtitleMono && 'font-mono')} title={subtitle}>{subtitle}</div>}
        {tags && tags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {tags.map((t) => (
              <span key={t.label} className={cn('inline-flex h-[18px] items-center gap-1 rounded-sm px-1.5 text-[11px] leading-none font-medium whitespace-nowrap', TAG_TONE[t.tone ?? 'neutral'])}>
                {t.icon && <t.icon className="size-3" aria-hidden />}
                {t.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
