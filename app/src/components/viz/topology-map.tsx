import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '~/lib/utils'
import { BreadcrumbTrail, EntityChip } from './entity-chip'
import { ENTITY_ICON, ENTITY_TINT, type EntityKind } from './entity-kind'
import { NodeCard, type NodeTag } from './node-card'
import type { DotStatus } from './status-dot'

export type TopologyNode = {
  id: string
  kind: EntityKind
  title: string
  subtitle?: string
  /** False when the subtitle is a sentence ("Daily at 03:00"), not a data value (a host, a bucket). */
  subtitleMono?: boolean
  /** What this node is, at a glance: "Self-hosted", "Cloud · prod", "Paused", "Cloudflare R2". */
  tags?: NodeTag[]
  status?: DotStatus
  to?: string
  /** Search params for the link, e.g. `{ focus: id }` to land on this entity's row. */
  search?: Record<string, string>
}

export type EdgeHealth = 'success' | 'danger' | 'running' | 'inactive'

export type TopologyEdge = {
  from: string
  to: string
  health: EdgeHealth
  /** Small inline label, e.g. "ran 2h ago" or "stored 2h ago". */
  label?: string
}

const EDGE_STROKE: Record<EdgeHealth, string> = {
  success: 'var(--success)',
  danger: 'var(--danger)',
  running: 'var(--running)',
  inactive: 'var(--muted-foreground)',
}

type Rect = { top: number; left: number; width: number; height: number }

/** Below this container width (px) the map switches from the 3-column graph to a stacked,
 * single-column layout: grouped Instances → Jobs → Destinations sections with short connector
 * strips between them and per-node connection chips instead of measured SVG edges. */
const STACK_BREAKPOINT = 780

/** Width of one node in the 3-column graph. Wide enough for a host name or a bucket path. */
const NODE_WIDTH = 'w-[228px]'

const EDGE_TO_DOT: Record<EdgeHealth, DotStatus> = {
  success: 'success',
  danger: 'danger',
  running: 'running',
  inactive: 'neutral',
}

/** What each column *is*, in the reader's words — the map is read left to right. */
const COLUMNS = {
  instance: { label: 'Instances', caption: 'The Convex deployments being backed up' },
  job: { label: 'Jobs', caption: 'What runs, and on which schedule' },
  destination: { label: 'Destinations', caption: 'Where the backup files are stored' },
} as const

/** Every node on a path through `id`: an instance lights up its jobs and their destinations, a
 * destination lights up the jobs writing to it and the instances behind those jobs. */
function pathThrough(id: string, edges: TopologyEdge[]): Set<string> {
  const set = new Set([id])
  const walk = (from: string, dir: 'down' | 'up') => {
    for (const e of edges) {
      const next = dir === 'down' ? (e.from === from ? e.to : null) : e.to === from ? e.from : null
      if (next && !set.has(next)) {
        set.add(next)
        walk(next, dir)
      }
    }
  }
  walk(id, 'down')
  walk(id, 'up')
  return set
}

type EdgeGeometry = { edge: TopologyEdge; d: string; x2: number; y2: number; labelFits: boolean; key: string }

/**
 * Routes every edge as a rounded orthogonal path. Each edge gets its own port on both nodes (spread
 * down the node's side, ordered by where the other end sits) and edges leaving different nodes turn
 * in different lanes — so lines that used to pile onto one shared spine, with their labels on top
 * of each other, now stay apart. The label rides the last horizontal stretch, right before the
 * arrowhead, where the edge is alone.
 */
function routeEdges(edges: TopologyEdge[], rects: Record<string, Rect>): EdgeGeometry[] {
  const drawable = edges.filter((e) => rects[e.from] && rects[e.to])
  const centerY = (id: string) => rects[id].top + rects[id].height / 2
  const out = new Map<string, TopologyEdge[]>()
  const inc = new Map<string, TopologyEdge[]>()
  for (const e of drawable) {
    out.set(e.from, [...(out.get(e.from) ?? []), e])
    inc.set(e.to, [...(inc.get(e.to) ?? []), e])
  }
  for (const list of out.values()) list.sort((a, b) => centerY(a.to) - centerY(b.to))
  for (const list of inc.values()) list.sort((a, b) => centerY(a.from) - centerY(b.from))
  // One turning lane per source node, per column gap (sources in a column share a right edge).
  const lanes = new Map<number, string[]>()
  for (const e of drawable) {
    const col = Math.round(rects[e.from].left)
    const list = lanes.get(col) ?? []
    if (!list.includes(e.from)) list.push(e.from)
    lanes.set(col, list)
  }
  for (const list of lanes.values()) list.sort((a, b) => centerY(a) - centerY(b))

  return drawable.map((edge, i) => {
    const from = rects[edge.from]
    const to = rects[edge.to]
    const o = out.get(edge.from)!
    const n = inc.get(edge.to)!
    const x1 = from.left + from.width
    const x2 = to.left
    const y1 = from.top + (from.height * (o.indexOf(edge) + 1)) / (o.length + 1)
    const y2 = to.top + (to.height * (n.indexOf(edge) + 1)) / (n.length + 1)
    const gap = x2 - x1
    const sources = lanes.get(Math.round(from.left))!
    const laneStep = Math.min(12, Math.max(0, gap * 0.4 - 20) / Math.max(1, sources.length - 1))
    const lane = x1 + Math.min(20, gap / 3) + sources.indexOf(edge.from) * laneStep
    const tip = x2 - 7 // the arrowhead takes the last 7px
    const r = Math.min(8, Math.abs(y2 - y1) / 2)
    const s = y2 > y1 ? 1 : -1
    const d =
      r < 1
        ? `M ${x1} ${y1} H ${tip}`
        : `M ${x1} ${y1} H ${lane - r} Q ${lane} ${y1} ${lane} ${y1 + s * r} V ${y2 - s * r} Q ${lane} ${y2} ${lane + r} ${y2} H ${tip}`
    const labelWidth = (edge.label?.length ?? 0) * 6.1 + 12
    // Room for the label between the turning lane and the arrowhead, and between neighbouring ports.
    const labelFits = x2 - lane > labelWidth + 28 && to.height / (n.length + 1) >= 17
    return { edge, d, x2, y2, labelFits, key: `${edge.from}-${edge.to}-${i}` }
  })
}

/**
 * TopologyMap (DESIGN.md §5.2/§5.6) — the Overview page's visual anchor: Instances → Jobs →
 * Destinations laid out in three captioned columns across the full width, joined by orthogonal SVG
 * edges that end in an arrowhead (data flows left to right) and are colored by the health of the
 * last run on that connection. Hovering a node highlights its whole path and dims the rest.
 * Pure React + SVG, positions measured from the live NodeCard DOM via ResizeObserver (no graph
 * library) so it stays correct through font loading, column-count changes and window resizes.
 *
 * Below `STACK_BREAKPOINT` (tracked via the same ResizeObserver, so it works inside any narrow
 * container, not just a narrow viewport) it renders `StackedTopology` instead: a vertical stack of
 * grouped sections with short colored connector strips between them and per-node connection chips
 * (so the relationship survives even without the side-by-side columns). Tapping a node there
 * mirrors desktop hover — first tap highlights its path, a second tap on the already-highlighted
 * node navigates.
 *
 * ```tsx
 * <TopologyMap
 *   instances={[{ id: 'i1', kind: 'instance', title: 'prod-eu', subtitle: 'prod-eu.example.com', tags: [{ label: 'Self-hosted' }], status: 'success', to: '/instances' }]}
 *   jobs={[{ id: 'j1', kind: 'job', title: 'nightly-prod', subtitle: 'Every 6 hours', subtitleMono: false, status: 'running', to: '/jobs' }]}
 *   destinations={[{ id: 'd1', kind: 'destination', title: 'prod-eu-backups', subtitle: 'acme-backups/convex', tags: [{ label: 'Cloudflare R2' }], status: 'success', to: '/destinations' }]}
 *   edges={[
 *     { from: 'i1', to: 'j1', health: 'running', label: 'running now' },
 *     { from: 'j1', to: 'd1', health: 'success', label: 'stored 2h ago' },
 *   ]}
 * />
 * ```
 */
export function TopologyMap({
  instances,
  jobs,
  destinations,
  edges,
  className,
}: {
  instances: TopologyNode[]
  jobs: TopologyNode[]
  destinations: TopologyNode[]
  edges: TopologyEdge[]
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const nodeRefs = useRef(new Map<string, HTMLDivElement>())
  const [rects, setRects] = useState<Record<string, Rect>>({})
  const [hovered, setHovered] = useState<string | null>(null)
  const [stacked, setStacked] = useState(false)
  const allNodes = [...instances, ...jobs, ...destinations]

  // Re-measure when cards are added, removed or reordered: a reorder moves cards without resizing anything.
  const orderKey = [instances, jobs, destinations].map((col) => col.map((n) => n.id).join(',')).join('|')
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const measure = () => {
      setStacked(container.getBoundingClientRect().width < STACK_BREAKPOINT)
      // Measured against the canvas (which scrolls with the nodes), not the scroll container.
      const base = (canvasRef.current ?? container).getBoundingClientRect()
      const next: Record<string, Rect> = {}
      for (const [id, el] of nodeRefs.current) {
        const r = el.getBoundingClientRect()
        next[id] = { top: r.top - base.top, left: r.left - base.left, width: r.width, height: r.height }
      }
      setRects(next)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    for (const el of nodeRefs.current.values()) ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey, edges.length, stacked])

const routed = useMemo(() => routeEdges(edges, rects), [edges, rects])
  const lit = useMemo(() => (hovered ? pathThrough(hovered, edges) : null), [hovered, edges])

  if (stacked) {
    return (
      <div ref={containerRef} className={cn('relative w-full', className)}>
        <StackedTopology
          instances={instances}
          jobs={jobs}
          destinations={destinations}
          edges={edges}
          hovered={hovered}
          setHovered={setHovered}
        />
        {allNodes.length === 0 && <div className="text-muted-foreground p-6 text-sm">Nothing to show yet.</div>}
      </div>
    )
  }

  const columnProps = { nodeRefs, setHovered, lit, allEmpty: allNodes.length === 0 }

  return (
    <div ref={containerRef} className={cn('relative w-full overflow-x-auto', className)}>
      <div ref={canvasRef} className="relative min-w-[764px]">
        {/* functional depth wash — the one decorative-looking gradient this system allows, because it's
            literally the canvas behind the graph, not a decorative page background. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-lg"
          style={{ background: 'radial-gradient(ellipse 80% 60% at 50% 0%, var(--accent), transparent 70%)' }}
        />
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {routed.map(({ edge, d, x2, y2, labelFits, key }) => {
            const on = lit != null && lit.has(edge.from) && lit.has(edge.to)
            const dimmed = lit != null && !on
            const stroke = EDGE_STROKE[edge.health]
            const labelWidth = (edge.label?.length ?? 0) * 6.1 + 12
            return (
              <g key={key} opacity={dimmed ? 0.18 : edge.health === 'inactive' ? 0.55 : 1}>
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={on ? 2 : 1.5}
                  strokeDasharray={edge.health === 'inactive' ? '4 3' : edge.health === 'running' ? '6 4' : undefined}
                  className={edge.health === 'running' ? 'edge-flow' : undefined}
                />
                <polygon points={`${x2 - 1},${y2} ${x2 - 8},${y2 - 4} ${x2 - 8},${y2 + 4}`} fill={stroke} />
                {edge.label && (labelFits || on) && (
                  <g transform={`translate(${x2 - 14 - labelWidth}, ${y2})`}>
                    <rect y={-8} width={labelWidth} height={16} rx={4} fill="var(--card)" stroke="var(--border)" />
                    <text x={labelWidth / 2} y={3.5} textAnchor="middle" className="font-mono" fontSize={10} fill={edge.health === 'danger' ? 'var(--danger)' : 'var(--muted-foreground)'}>
                      {edge.label}
                    </text>
                  </g>
                )}
              </g>
            )
          })}
        </svg>

        <div className="relative z-10 flex justify-between gap-10 p-2">
          <Column kind="instance" nodes={instances} {...columnProps} />
          <Column kind="job" nodes={jobs} {...columnProps} />
          <Column kind="destination" nodes={destinations} {...columnProps} />
        </div>
        {allNodes.length === 0 && <div className="text-muted-foreground relative z-10 p-6 text-sm">Nothing to show yet.</div>}
      </div>
    </div>
  )
}

function Column({
  kind,
  nodes,
  nodeRefs,
  lit,
  setHovered,
  allEmpty,
}: {
  kind: keyof typeof COLUMNS
  nodes: TopologyNode[]
  nodeRefs: React.MutableRefObject<Map<string, HTMLDivElement>>
  /** Nodes on the hovered path (everything else dims), or null when nothing is hovered. */
  lit: Set<string> | null
  setHovered: (id: string | null) => void
  /** The whole map (all three columns) is empty — the caller already shows one "Nothing to show
   * yet" message, so this column stays silent rather than piling on a second empty note. */
  allEmpty: boolean
}): ReactNode {
  if (nodes.length === 0 && allEmpty) return null
  const { label, caption } = COLUMNS[kind]
  const Icon = ENTITY_ICON[kind]
  const tint = ENTITY_TINT[kind]
  return (
    <div className={cn('flex shrink-0 flex-col gap-4', NODE_WIDTH)}>
      <div>
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Icon className={cn('size-3.5', tint.fg)} aria-hidden />
          {label}
          <span className="text-muted-foreground font-mono text-xs font-normal">{nodes.length}</span>
          {kind !== 'destination' && <ChevronRight className="text-muted-foreground/60 ml-auto size-3.5" aria-hidden />}
        </div>
        <p className="text-muted-foreground mt-0.5 text-xs">{caption}</p>
      </div>
      {nodes.length === 0 ? (
        <div className="border-border/60 text-muted-foreground flex h-[72px] w-full items-center justify-center rounded-lg border border-dashed p-3 text-center text-xs">
          No {label.toLowerCase()} yet
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {nodes.map((n) => (
            <div
              key={n.id}
              ref={(el) => {
                if (el) nodeRefs.current.set(n.id, el)
                else nodeRefs.current.delete(n.id)
              }}
              onMouseEnter={() => setHovered(n.id)}
              onMouseLeave={() => setHovered(null)}
              className={cn('transition-opacity', lit && !lit.has(n.id) && 'opacity-40')}
            >
              <NodeCard
                id={n.id}
                kind={n.kind}
                title={n.title}
                subtitle={n.subtitle}
                subtitleMono={n.subtitleMono}
                tags={n.tags}
                status={n.status}
                to={n.to}
                search={n.search}
                className={cn('w-full', lit?.has(n.id) && 'border-ring')}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Narrow-container layout (< `STACK_BREAKPOINT`): the same three groups stacked vertically instead
 * of side-by-side columns, since there's no room to measure and route orthogonal edges between
 * columns that no longer exist. Each inter-group gap gets a short colored `GroupConnector` strip
 * (one line per edge between the two groups, same health coloring/animation as the desktop SVG
 * edges) and every node gets its connections rendered inline as `EntityChip`s, so "what connects
 * to what" survives the loss of the side-by-side graph.
 */
function StackedTopology({
  instances,
  jobs,
  destinations,
  edges,
  hovered,
  setHovered,
}: {
  instances: TopologyNode[]
  jobs: TopologyNode[]
  destinations: TopologyNode[]
  edges: TopologyEdge[]
  hovered: string | null
  setHovered: (id: string | null) => void
}) {
  const byId = new Map(
    [...instances, ...jobs, ...destinations].map((n) => [n.id, n] as const),
  )
  const edgesBetween = (from: TopologyNode[], to: TopologyNode[]) => {
    const fromIds = new Set(from.map((n) => n.id))
    const toIds = new Set(to.map((n) => n.id))
    return edges.filter((e) => fromIds.has(e.from) && toIds.has(e.to))
  }

  return (
    // Tapping blank space between/around nodes clears the selection (mirrors mouse-leave on desktop).
    <div className="flex flex-col" onClick={() => setHovered(null)}>
      <StackedGroup label="Instances" nodes={instances} edges={edges} direction="out" byId={byId} hovered={hovered} setHovered={setHovered} emptyHint="Add an instance to start protecting it." />
      <GroupConnector edges={edgesBetween(instances, jobs)} hovered={hovered} />
      <StackedGroup label="Jobs" nodes={jobs} edges={edges} direction="both" byId={byId} hovered={hovered} setHovered={setHovered} emptyHint="No job is protecting any instance yet." />
      <GroupConnector edges={edgesBetween(jobs, destinations)} hovered={hovered} />
      <StackedGroup label="Destinations" nodes={destinations} edges={edges} direction="in" byId={byId} hovered={hovered} setHovered={setHovered} emptyHint="Add a destination to store backups in." />
    </div>
  )
}

function StackedGroup({
  label,
  nodes,
  edges,
  direction,
  byId,
  hovered,
  setHovered,
  emptyHint,
}: {
  label: string
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  /** Which side of each edge this group's chips should show: instances only show what they feed
   * ("out"), destinations only show what feeds them ("in"), jobs show both. */
  direction: 'in' | 'out' | 'both'
  byId: Map<string, TopologyNode>
  hovered: string | null
  setHovered: (id: string | null) => void
  emptyHint: string
}) {
  if (nodes.length === 0) {
    return (
      <div className="flex flex-col gap-3 py-2">
        <div className="text-muted-foreground text-xs font-medium">{label} 0</div>
        <div className="border-border/60 text-muted-foreground rounded-lg border border-dashed p-4 text-center text-xs">{emptyHint}</div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3 py-2">
      <div className="text-muted-foreground text-xs font-medium">
        {label} <span className="font-mono">{nodes.length}</span>
      </div>
      <div className="flex flex-col gap-3">
        {nodes.map((n) => (
          <StackedNode key={n.id} node={n} edges={edges} direction={direction} byId={byId} hovered={hovered} setHovered={setHovered} />
        ))}
      </div>
    </div>
  )
}

function StackedNode({
  node,
  edges,
  direction,
  byId,
  hovered,
  setHovered,
}: {
  node: TopologyNode
  edges: TopologyEdge[]
  direction: 'in' | 'out' | 'both'
  byId: Map<string, TopologyNode>
  hovered: string | null
  setHovered: (id: string | null) => void
}) {
  const selected = hovered === node.id
  const dimmed = hovered != null && !selected

  const outgoing = direction !== 'in' ? edges.filter((e) => e.from === node.id) : []
  const incoming = direction !== 'out' ? edges.filter((e) => e.to === node.id) : []
  const hasConnections = outgoing.length > 0 || incoming.length > 0

  return (
    <div
      className={cn('transition-opacity', dimmed && 'opacity-60')}
      // Capture-phase: on the first tap of an unselected node, swallow the click before NodeCard's
      // internal <Link> navigates, so it highlights the node's path instead (mirrors desktop
      // hover). Tapping the same, already-selected node a second time lets the Link through and
      // navigates — the node stays a real link, it just needs one extra tap on touch.
      onClickCapture={(e) => {
        if (!selected) {
          e.preventDefault()
          e.stopPropagation()
          setHovered(node.id)
        } else {
          e.stopPropagation()
        }
      }}
    >
      <NodeCard
        id={node.id}
        kind={node.kind}
        title={node.title}
        subtitle={node.subtitle}
        subtitleMono={node.subtitleMono}
        tags={node.tags}
        status={node.status}
        to={node.to}
        search={node.search}
        className={cn('w-full', selected && 'border-ring')}
      />
      {hasConnections ? (
        <BreadcrumbTrail className="mt-1.5 pl-1">
          {incoming.map((e) => {
            const from = byId.get(e.from)
            if (!from) return null
            return (
              <span key={`in-${e.from}`} className="flex items-center gap-1.5">
                <span aria-hidden className="text-muted-foreground text-xs">←</span>
                <EntityChip kind={from.kind} name={from.title} to={from.to} search={from.search} status={EDGE_TO_DOT[e.health]} size="sm" />
              </span>
            )
          })}
          {outgoing.map((e) => {
            const to = byId.get(e.to)
            if (!to) return null
            return (
              <span key={`out-${e.to}`} className="flex items-center gap-1.5">
                <span aria-hidden className="text-muted-foreground text-xs">→</span>
                <EntityChip kind={to.kind} name={to.title} to={to.to} search={to.search} status={EDGE_TO_DOT[e.health]} size="sm" />
              </span>
            )
          })}
        </BreadcrumbTrail>
      ) : (
        <p className="text-muted-foreground mt-1.5 pl-1 text-xs">No connections yet.</p>
      )}
    </div>
  )
}

/** A short strip of vertical, per-edge colored lines between two stacked groups — the stacked
 * layout's stand-in for the desktop orthogonal SVG edge (there's no second column to route a path
 * to), same health coloring, dashing and `edge-flow` running-animation as `TopologyMap`'s main SVG. */
function GroupConnector({ edges, hovered }: { edges: TopologyEdge[]; hovered: string | null }) {
  if (edges.length === 0) return null
  const n = edges.length
  return (
    <svg className="h-6 w-full shrink-0" width="100%" height={24} aria-hidden>
      {edges.map((edge, i) => {
        const x = `${((i + 1) / (n + 1)) * 100}%`
        const connected = hovered != null && (edge.from === hovered || edge.to === hovered)
        const dimmed = hovered != null && !connected
        return (
          <line
            key={`${edge.from}-${edge.to}-${i}`}
            x1={x}
            x2={x}
            y1={0}
            y2={24}
            stroke={EDGE_STROKE[edge.health]}
            strokeWidth={connected ? 2.5 : 1.5}
            strokeDasharray={edge.health === 'inactive' ? '4 3' : edge.health === 'running' ? '6 4' : undefined}
            opacity={dimmed ? 0.25 : edge.health === 'inactive' ? 0.4 : 1}
            className={edge.health === 'running' ? 'edge-flow' : undefined}
          />
        )
      })}
    </svg>
  )
}
