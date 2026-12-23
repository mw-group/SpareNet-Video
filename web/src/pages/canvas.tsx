// The project as a canvas: every node is a card, every line says "this was made from that". Cards can
// be dragged, the canvas panned and zoomed; where a card was put is remembered on the server. A card
// that was never moved sits where the automatic layout puts it, column by column in the order of work.

import { Background, Controls, Handle, MiniMap, Position, ReactFlow, type Edge, type Node as FlowNode, type NodeChangeset, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Loader2, Wand2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Node, type Status } from '../api';
import { useT, type Key } from '../i18n';
import { Pill, cx } from '../ui';
import { Picture, TONE } from './project';

const CARD = { width: 240, height: 196 };
const GAP = { x: 90, y: 28 };

/**
 * Where every node goes when nobody has moved it: a node stands one column to the right of the last
 * thing it was made from, and each column is centred on the same middle line.
 */
export function autoLayout(nodes: Node[]): Map<string, { x: number; y: number }> {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const depth = new Map<string, number>();
  const depthOf = (n: Node): number => {
    const known = depth.get(n.key);
    if (known !== undefined) return known;
    depth.set(n.key, 0);
    const d = n.needs.length ? 1 + Math.max(...n.needs.map((k) => (byKey.get(k) ? depthOf(byKey.get(k)!) : -1))) : 0;
    depth.set(n.key, d);
    return d;
  };
  const columns = new Map<number, Node[]>();
  for (const n of nodes) {
    const d = depthOf(n);
    columns.set(d, [...(columns.get(d) ?? []), n]);
  }
  const out = new Map<string, { x: number; y: number }>();
  for (const [d, list] of columns) {
    const total = list.length * CARD.height + (list.length - 1) * GAP.y;
    list.forEach((n, i) => out.set(n.id, { x: d * (CARD.width + GAP.x), y: i * (CARD.height + GAP.y) - total / 2 }));
  }
  return out;
}

const LINE: Record<Status, string> = { waiting: 'var(--line)', ready: 'var(--line)', queued: 'var(--warn)', running: 'var(--warn)', review: 'var(--pri)', confirmed: 'var(--ok)', failed: 'var(--err)', stale: 'var(--warn)' };

type CardData = { node: Node; picked: boolean };

const Card = memo(function Card({ data }: NodeProps<FlowNode<CardData>>) {
  const { t } = useT();
  const { node, picked } = data;
  const busy = node.status === 'queued' || node.status === 'running';
  const script = node.kind === 'script' ? (node.version?.data as { shots?: { seconds: number }[] } | undefined) : undefined;
  return (
    <div style={{ width: CARD.width, height: CARD.height }}
      className={cx('flex flex-col gap-2 rounded-xl border bg-card p-2.5 text-ink', picked ? 'border-pri ring-2 ring-pri/40' : node.status === 'stale' ? 'border-warn/60' : node.status === 'failed' ? 'border-err/60' : 'border-line')}>
      <Handle type="target" position={Position.Left} isConnectable={false} className="!border-0 !bg-line" />
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{t(('kind.' + node.kind) as Key, { title: node.title })}</span>
        <Pill tone={TONE[node.status]}>{busy && <Loader2 size={12} className="mr-1 animate-spin" />}{t(('status.' + node.status) as Key)}</Pill>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-soft/50 text-xs text-mute">
        {script?.shots ? <span className="px-3 text-center text-sm text-dim">{t('canvas.shots', { n: script.shots.length, seconds: script.shots.reduce((s, k) => s + k.seconds, 0) })}</span>
          : node.version?.file ? <Thumb node={node} />
          : node.error ? <span className="px-3 text-center text-err">{node.error.slice(0, 80)}</span>
          : busy ? <Loader2 size={20} className="animate-spin text-pri" /> : null}
      </div>
      <Handle type="source" position={Position.Right} isConnectable={false} className="!border-0 !bg-line" />
    </div>
  );
});

/** A still for the card: a clip shows its first frame and does not play here. */
function Thumb({ node }: { node: Node }) {
  const v = node.version!;
  if (v.mime?.startsWith('video/')) return <video className="h-full w-full object-contain" src={v.file + '#t=0.1'} preload="metadata" muted playsInline />;
  if (v.mime?.startsWith('audio/')) return <span>♪</span>;
  return <Picture version={v} />;
}

const TYPES = { card: Card };
const HANDLES = [
  { type: 'target' as const, position: Position.Left, x: 0, y: CARD.height / 2, width: 1, height: 1 },
  { type: 'source' as const, position: Position.Right, x: CARD.width, y: CARD.height / 2, width: 1, height: 1 },
];

export function Canvas({ projectId, nodes, picked, pick }: { projectId: string; nodes: Node[]; picked: string | null; pick: (id: string | null) => void }) {
  const { t } = useT();
  // Positions being dragged right now. They win over what the server last said until the drag is saved.
  const [moved, setMoved] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [reset, setReset] = useState(false);
  const auto = useMemo(() => autoLayout(nodes), [nodes]);

  // Nodes come and go when the script changes: forget local positions of nodes that no longer exist.
  const ids = nodes.map((n) => n.id).join(',');
  useEffect(() => { setMoved((m) => new Map([...m].filter(([id]) => ids.includes(id)))); }, [ids]);

  const flowNodes = useMemo<FlowNode<CardData>[]>(() => nodes.map((n) => ({
    id: n.id, type: 'card', position: moved.get(n.id) ?? (reset ? null : n.at) ?? auto.get(n.id) ?? { x: 0, y: 0 },
    data: { node: n, picked: n.id === picked }, draggable: true, selectable: false, connectable: false,
    // Size and line ends are given, not measured: every card is the same size, so the canvas can draw at once.
    width: CARD.width, height: CARD.height, handles: HANDLES,
  })), [nodes, moved, auto, picked, reset]);

  const edges = useMemo<Edge[]>(() => {
    const byKey = new Map(nodes.map((n) => [n.key, n]));
    return nodes.flatMap((n) => n.needs.flatMap((k) => {
      const from = byKey.get(k);
      if (!from) return [];
      const busy = n.status === 'queued' || n.status === 'running';
      // A line is green once what it starts from is confirmed, amber while its end is being made or is out of date.
      const color = n.status === 'stale' || busy ? LINE[n.status] : from.status === 'confirmed' ? LINE.confirmed : LINE.waiting;
      return [{ id: from.id + '>' + n.id, source: from.id, target: n.id, animated: busy, style: { stroke: color, strokeWidth: 1.5 }, focusable: false, selectable: false }];
    }));
  }, [nodes]);

  // The canvas reports a drag as a set of changes; applying it to the cards as they are now gives the new positions.
  const shown = useRef(flowNodes);
  shown.current = flowNodes;
  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode<CardData>>) => {
    const before = new Map(shown.current.map((n) => [n.id, n.position]));
    const next = changes.applyTo(shown.current).filter((n) => { const p = before.get(n.id); return p && (p.x !== n.position.x || p.y !== n.position.y); });
    if (next.length) setMoved((m) => { const out = new Map(m); for (const n of next) out.set(n.id, n.position); return out; });
  }, []);

  const save = useCallback((_: unknown, node: FlowNode) => {
    setReset(false);
    void api(`/projects/${projectId}/layout`, { places: [{ id: node.id, x: node.position.x, y: node.position.y }] }).catch(() => undefined);
  }, [projectId]);

  const tidy = () => {
    setMoved(new Map());
    setReset(true);
    void api(`/projects/${projectId}/layout`, { places: [] }).catch(() => undefined);
  };

  return (
    <ReactFlow nodes={flowNodes} edges={edges} nodeTypes={TYPES} onNodesChange={onNodesChange} onNodeDragStop={save}
      onNodeClick={(_, n) => pick(n.id === picked ? null : n.id)} onPaneClick={() => pick(null)}
      forceColorMode="dark" fitView fitViewOptions={{ padding: 0.15, maxZoom: 1 }} minZoom={0.15} maxZoom={2}
      nodesConnectable={false} elementsSelectable={false} deleteKeyCode={null} proOptions={{ hideAttribution: false }}
      style={{ background: 'var(--bg)' }}>
      <Background color="var(--line)" gap={24} />
      <Controls showInteractive={false} position="bottom-left">
        <button type="button" className="react-flow__controls-button" onClick={tidy} title={t('canvas.tidy')} aria-label={t('canvas.tidy')}><Wand2 size={14} /></button>
      </Controls>
      <MiniMap pannable zoomable position="bottom-right" style={{ background: 'var(--panel)' }} maskColor="rgba(0,0,0,0.5)"
        nodeColor={(n) => LINE[(n.data as CardData).node.status]} nodeStrokeWidth={0} />
    </ReactFlow>
  );
}
