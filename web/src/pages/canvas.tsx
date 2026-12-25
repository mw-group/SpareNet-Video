// The project as a canvas. Every node is a card that shows what it holds without being opened: the
// script as text, a character with its description, a shot with what happens in it, clips that play in
// place. Cards stand in blocks in the order of work: script, characters and places, shots, final film.
// Cards can be dragged, the canvas panned and zoomed; where a card was put is remembered on the server.
// The right mouse button opens a menu: on the empty canvas to add things, on a card for what can be done
// with it. Besides the nodes the script calls for there are nodes of the user's own; a line drawn from a
// picture to one of those makes the picture something it goes by.

import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, type Connection, type Edge, type Node as FlowNode, type NodeChangeset, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Check, Clapperboard, Copy, Film, Grip, History, Image, ImagePlus, ImageUp, Link2, Loader2, MapPin, MessageSquarePlus, Pencil, RefreshCw, Send, StickyNote, Trash2, Unlink, UserPlus, Video, Wand2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CLIP_KINDS, PICTURE_KINDS, api, money, type Node, type Status } from '../api';
import { useT, type Key } from '../i18n';
import { Button, Pill, cx } from '../ui';
import { AddToScript, FreeForm, Give, Menu, Place, Refs, Remove, nameOf, type Entry, type ScriptData } from './canvas-menu';
import { CraftLine } from './coach';
import { TONE } from './project';

// Every kind of card has its own fixed size, so the canvas can lay everything out without measuring.
const SIZE: Record<string, { w: number; h: number }> = {
  script: { w: 440, h: 640 },
  character_design: { w: 300, h: 450 }, character_turn: { w: 360, h: 300 }, character_faces: { w: 360, h: 300 },
  scene_main: { w: 360, h: 400 }, scene_views: { w: 360, h: 300 },
  board: { w: 360, h: 440 }, shot: { w: 360, h: 400 },
  music: { w: 360, h: 190 }, final: { w: 600, h: 500 },
  free_image: { w: 360, h: 400 }, free_video: { w: 360, h: 400 }, note: { w: 260, h: 200 },
};
const sizeOf = (kind: string) => SIZE[kind] ?? { w: 320, h: 300 };
const GAP = 40;
const BLOCK = 140;
/** Room above a row of cards for the title of its block. */
const TITLE = 60;

interface Placed { at: Map<string, { x: number; y: number }>; titles: { id: string; step: string; x: number; y: number }[] }

/**
 * Where every card goes when nobody has moved it. A character is one row (design, three views,
 * expressions), a place is one row, and the shots run left to right in the order they are shown, each
 * with its opening frame above its clip.
 */
export function autoLayout(nodes: Node[]): Placed {
  const at = new Map<string, { x: number; y: number }>();
  const titles: Placed['titles'] = [];
  const of = (kind: string) => nodes.filter((n) => n.kind === kind);
  const find = (key: string) => nodes.find((n) => n.key === key);
  let x = 0;

  const script = of('script')[0];
  if (script) { at.set(script.id, { x, y: 0 }); titles.push({ id: 'script', step: 'script', x, y: -TITLE }); x += SIZE.script.w + BLOCK; }

  // Characters, then places: one row each.
  let y = 0;
  let wide = 0;
  const row = (keys: string[]) => {
    let rx = x;
    let tall = 0;
    for (const key of keys) {
      const n = find(key);
      if (!n) continue;
      at.set(n.id, { x: rx, y });
      rx += sizeOf(n.kind).w + GAP;
      tall = Math.max(tall, sizeOf(n.kind).h);
    }
    wide = Math.max(wide, rx - GAP - x);
    y += tall + GAP;
  };
  const designs = of('character_design');
  if (designs.length) titles.push({ id: 'characters', step: 'characters', x, y: y - TITLE });
  for (const d of designs) { const [, id] = d.key.split(':'); row([d.key, `char:${id}:turn`, `char:${id}:faces`]); }
  const places = of('scene_main');
  if (places.length) { if (designs.length) y += TITLE; titles.push({ id: 'scenes', step: 'scenes', x, y: y - TITLE }); }
  for (const p of places) { const [, id] = p.key.split(':'); row([p.key, `scene:${id}:views`]); }
  if (wide) x += wide + BLOCK;

  // Shots in the order they are shown.
  const boards = of('board');
  if (boards.length) {
    const below = SIZE.board.h + GAP + TITLE;
    titles.push({ id: 'storyboard', step: 'storyboard', x, y: -TITLE }, { id: 'videos', step: 'videos', x, y: below - TITLE });
    for (const b of boards) {
      const [, id] = b.key.split(':');
      at.set(b.id, { x, y: 0 });
      const clip = find(`shot:${id}:video`);
      if (clip) at.set(clip.id, { x, y: below });
      x += SIZE.board.w + GAP;
    }
    x += BLOCK - GAP;
  }

  const final = of('final')[0];
  const music = of('music')[0];
  if (final) { at.set(final.id, { x, y: 0 }); titles.push({ id: 'final', step: 'final', x, y: -TITLE }); }
  if (music) { const my = final ? SIZE.final.h + GAP + TITLE : 0; at.set(music.id, { x, y: my }); titles.push({ id: 'sound', step: 'sound', x, y: my - TITLE }); }

  // Anything this layout does not know yet goes in a row under the script.
  let ox = 0;
  for (const n of nodes) if (!at.has(n.id)) { at.set(n.id, { x: ox, y: SIZE.script.h + BLOCK }); ox += sizeOf(n.kind).w + GAP; }
  return { at, titles };
}

const LINE: Record<Status, string> = { waiting: 'var(--line)', ready: 'var(--line)', queued: 'var(--warn)', running: 'var(--warn)', review: 'var(--pri)', confirmed: 'var(--ok)', failed: 'var(--err)', stale: 'var(--warn)' };

type Act = (path: string, body?: unknown) => Promise<void>;
type CardData = { node: Node; picked: boolean; script: ScriptData | null; act: Act };
/** A picture can be linked from; a picture or clip of the user's own can be linked to. */
const givesRef = (n: Node) => PICTURE_KINDS.includes(n.kind);
const takesRef = (n: Node) => n.kind === 'free_image' || n.kind === 'free_video';

/** A label with its text, for the small facts under a picture. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="text-xs leading-snug"><span className="text-mute">{label}　</span><span className="text-dim">{children}</span></div>;
}

/** What a card says about its node besides the picture: taken from the script, never asked from the server again. */
function Words({ node, script }: { node: Node; script: ScriptData | null }) {
  const { t } = useT();
  const [, id] = node.key.split(':');
  const name = (who: string) => script?.characters?.find((c) => c.id === who)?.name ?? who;
  if (node.kind === 'script') {
    const s = node.version?.data as ScriptData | undefined;
    if (!s?.shots) return null;
    return (
      <div className="nowheel min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        <div className="text-xs text-mute">{t('canvas.shots', { n: s.shots.length, seconds: s.shots.reduce((n, k) => n + k.seconds, 0) })} · {(s.characters ?? []).map((c) => c.name).join('、')}</div>
        {s.shots.map((k, i) => (
          <div key={k.id} className="rounded-lg bg-soft/60 px-2.5 py-2">
            <div className="text-xs text-mute">{t('node.shotLine', { n: i + 1, seconds: k.seconds, scene: s.scenes?.find((x) => x.id === k.scene)?.name ?? k.scene })}</div>
            <div className="mt-0.5 text-[13px] leading-snug">{k.picture}</div>
            {k.lines.map((l, j) => <div key={j} className="text-[13px] leading-snug text-dim">{name(l.who)}：{l.text}</div>)}
          </div>
        ))}
      </div>
    );
  }
  if (node.kind === 'character_design') {
    const c = script?.characters?.find((x) => x.id === id);
    if (!c) return null;
    return <div className="nowheel min-h-0 flex-1 space-y-1 overflow-y-auto pr-1"><Fact label={t('canvas.look')}>{c.look}</Fact>{c.voice && <Fact label={t('canvas.voice')}>{c.voice}</Fact>}</div>;
  }
  if (node.kind === 'scene_main') {
    const s = script?.scenes?.find((x) => x.id === id);
    if (!s) return null;
    return <div className="nowheel min-h-0 flex-1 overflow-y-auto pr-1"><Fact label={t('canvas.look')}>{s.look}</Fact></div>;
  }
  if (node.kind === 'board' || node.kind === 'shot') {
    const k = script?.shots?.find((x) => x.id === id);
    if (!k) return null;
    return (
      <div className="nowheel min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
        <div className="text-xs text-mute">{k.seconds}s · {script?.scenes?.find((x) => x.id === k.scene)?.name ?? k.scene}{k.characters.length ? ' · ' + k.characters.map(name).join('、') : ''}</div>
        {node.kind === 'board' && <div className="text-[13px] leading-snug">{k.picture}</div>}
        {node.kind === 'board' && <CraftLine shot={k} />}
        {node.kind === 'board' && k.camera && <Fact label={t('canvas.camera')}>{k.camera}</Fact>}
        {k.lines.map((l, j) => <div key={j} className="text-[13px] leading-snug text-dim">{name(l.who)}：{l.text}</div>)}
        {node.kind === 'shot' && k.sound && <Fact label={t('canvas.sound')}>{k.sound}</Fact>}
      </div>
    );
  }
  if (node.free) {
    return (
      <div className="nowheel min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
        {node.kind === 'free_video' && <div className="text-xs text-mute">{node.free.seconds}s{node.extra ? ' · ' + t('free.inFilm') : ''}</div>}
        <div className="text-[13px] leading-snug whitespace-pre-wrap">{node.free.prompt}</div>
      </div>
    );
  }
  if (node.kind === 'final' && script?.shots) {
    return <div className="text-xs text-mute">{t('canvas.shots', { n: script.shots.length, seconds: script.shots.reduce((n, k) => n + k.seconds, 0) })}</div>;
  }
  return null;
}

/** The picture, clip or sound of a card. Clips and sound play right here. */
function Media({ node }: { node: Node }) {
  const v = node.version;
  if (!v?.file) return null;
  const tall = node.kind === 'character_design' ? 'h-[210px]' : node.kind === 'final' ? 'h-[330px]' : node.kind === 'music' ? 'h-[64px]' : 'h-[190px]';
  if (v.mime?.startsWith('audio/')) return <audio className="nodrag w-full shrink-0" src={v.file} controls preload="none" />;
  if (v.mime?.startsWith('video/')) return <video className={cx('nodrag w-full shrink-0 rounded-lg bg-black object-contain', tall)} src={v.file + '#t=0.1'} controls playsInline preload="metadata" />;
  return <img className={cx('w-full shrink-0 rounded-lg bg-black/30 object-contain', tall)} src={v.file} alt="" loading="lazy" draggable={false} />;
}

const Card = memo(function Card({ data }: NodeProps<FlowNode<CardData>>) {
  const { t } = useT();
  const { node, picked, script, act } = data;
  const { w, h } = sizeOf(node.kind);
  const busy = node.status === 'queued' || node.status === 'running';
  const made = !!node.version;
  const v = node.version;
  // Only making and confirming are on the card itself; everything else is in the detail panel and the right-button menu.
  // A press on a button must not also count as a click on the card.
  const press = (path: string, body?: unknown) => (e: React.MouseEvent) => { e.stopPropagation(); void act(path, body); };
  // The ends a line can be drawn from or to are shown larger, so that they can be caught with the pointer.
  const end = (on: boolean) => (on ? '!h-3 !w-3 !border-2 !border-card !bg-pri' : '!border-0 !bg-line');
  if (node.kind === 'note') {
    return (
      <div style={{ width: w, height: h }} className={cx('flex flex-col gap-2 rounded-xl border bg-warn/10 p-3 text-ink', picked ? 'border-warn ring-2 ring-warn/40' : 'border-warn/40')}>
        <div className="shrink-0 text-xs font-medium text-warn">{t('kind.note')}</div>
        <div className="nowheel min-h-0 flex-1 overflow-y-auto text-[13px] leading-snug whitespace-pre-wrap">{node.free?.prompt}</div>
      </div>
    );
  }
  return (
    <div style={{ width: w, height: h }}
      className={cx('flex flex-col gap-2 rounded-xl border bg-card p-3 text-ink', picked ? 'border-pri ring-2 ring-pri/40' : node.status === 'stale' ? 'border-warn/60' : node.status === 'failed' ? 'border-err/60' : 'border-line')}>
      <Handle id="l" type="target" position={Position.Left} isConnectable={takesRef(node)} className={end(takesRef(node))} />
      <Handle id="t" type="target" position={Position.Top} isConnectable={false} className="!border-0 !bg-line" />
      <div className="flex shrink-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(('kind.' + node.kind) as Key, { title: node.title })}</span>
        <Pill tone={TONE[node.status]}>{busy && <Loader2 size={12} className="mr-1 animate-spin" />}{t(('status.' + node.status) as Key)}</Pill>
      </div>
      {made ? <Media node={node} /> : (
        <div className="flex h-[120px] shrink-0 items-center justify-center rounded-lg bg-soft/50 text-xs text-mute">
          {busy ? <Loader2 size={22} className="animate-spin text-pri" /> : t(('status.' + node.status) as Key)}
        </div>
      )}
      <Words node={node} script={script} />
      {node.error && <p className="shrink-0 text-xs text-err">{node.error === 'blocked' ? t('node.blocked') : node.error.slice(0, 140)}</p>}
      <div className="mt-auto shrink-0 space-y-1.5">
        {v?.note && <div className="line-clamp-2 text-xs text-warn">{t('msg.note', { note: v.note })}</div>}
        {v && <div className="truncate text-xs text-mute">{t('node.version', { n: v.n, cost: money(v.cost) })}</div>}
        {node.own && <div className="truncate text-xs text-pri">{t('own.inUse')}{node.own.prompt ? '：' + node.own.prompt : ''}</div>}
        {!busy && node.status !== 'waiting' && (
          <div className="nodrag flex flex-wrap gap-1.5">
            {node.price !== null && (node.status === 'ready' || node.status === 'failed' || node.status === 'stale') && (
              <Button size="sm" kind={made ? 'soft' : 'primary'} onClick={press(`/nodes/${node.id}/run`, {})}>{made && <RefreshCw size={13} />}{t(made ? 'node.again' : 'node.make', { n: money(node.price) })}</Button>
            )}
            {(node.status === 'review' || node.status === 'stale') && made && (
              <Button size="sm" kind="primary" onClick={press(`/nodes/${node.id}/confirm`)}><Check size={13} />{t(node.status === 'stale' ? 'node.keep' : 'node.confirm')}</Button>
            )}
          </div>
        )}
      </div>
      <Handle id="r" type="source" position={Position.Right} isConnectable={givesRef(node) && made} className={end(givesRef(node) && made)} />
      <Handle id="b" type="source" position={Position.Bottom} isConnectable={false} className="!border-0 !bg-line" />
    </div>
  );
});

/** The name of a block of cards, standing above it. */
const Title = memo(function Title({ data }: NodeProps<FlowNode<{ text: string }>>) {
  return <div className="pointer-events-none text-2xl font-semibold whitespace-nowrap text-dim">{data.text}</div>;
});

const TYPES = { card: Card, title: Title };
const handlesOf = (kind: string) => {
  const { w, h } = sizeOf(kind);
  return [
    { id: 'l', type: 'target' as const, position: Position.Left, x: 0, y: h / 2, width: 1, height: 1 },
    { id: 't', type: 'target' as const, position: Position.Top, x: w / 2, y: 0, width: 1, height: 1 },
    { id: 'r', type: 'source' as const, position: Position.Right, x: w, y: h / 2, width: 1, height: 1 },
    { id: 'b', type: 'source' as const, position: Position.Bottom, x: w / 2, y: h, width: 1, height: 1 },
  ];
};

type Open =
  | { is: 'menu'; x: number; y: number; at: { x: number; y: number }; node?: Node; edge?: { from: string; to: string } }
  | { is: 'script'; what: 'character' | 'scene' | 'shot' }
  | { is: 'free'; kind: string; at?: { x: number; y: number }; node?: string }
  | { is: 'refs' | 'give' | 'place' | 'remove'; node: string };

export function Canvas({ projectId, nodes, picked, pick, act, own, history, reload, edit }: { projectId: string; nodes: Node[]; picked: string | null; pick: (id: string | null) => void; act: Act; own: (node: Node) => void; history: (node: Node) => void; reload: () => Promise<void>; edit: () => void }) {
  const { t } = useT();
  const [open, setOpen] = useState<Open | null>(null);
  const [dots, setDots] = useState(() => localStorage.getItem('video.dots') !== 'off');
  const flow = useRef<ReactFlowInstance<FlowNode, Edge> | null>(null);
  const shut = useCallback(() => setOpen(null), []);
  // Positions being dragged right now. They win over what the server last said until the drag is saved.
  const [moved, setMoved] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [reset, setReset] = useState(false);
  // The layout depends on which nodes there are, not on their state: it is worked out again only when a node comes or goes.
  const shape = nodes.map((n) => n.id + n.kind).join(',');
  const auto = useMemo(() => autoLayout(nodes), [shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const script = (nodes.find((n) => n.kind === 'script')?.version?.data ?? null) as ScriptData | null;
  const acting = useRef(act);
  acting.current = act;
  const stable = useCallback<Act>((path, body) => acting.current(path, body), []);

  // Nodes come and go when the script changes: forget local positions of nodes that no longer exist.
  useEffect(() => { setMoved((m) => new Map([...m].filter(([id]) => shape.includes(id)))); }, [shape]);
  // Once a card of the script has a place of its own, the block titles would stand over the wrong cards, so they are shown for the automatic layout only.
  // Nodes of the user's own always have a place of their own and do not count.
  const mine = new Set(nodes.filter((n) => n.step === 'free').map((n) => n.id));
  const free = !reset && ([...moved.keys()].some((id) => !mine.has(id)) || nodes.some((n) => n.at && n.step !== 'free'));

  const flowNodes = useMemo<FlowNode[]>(() => [
    ...(free ? [] : auto.titles.map((x): FlowNode => ({ id: 'title:' + x.id, type: 'title', position: { x: x.x, y: x.y }, data: { text: t(('step.' + x.step) as Key) }, draggable: false, selectable: false, connectable: false, width: 300, height: 36 }))),
    ...nodes.map((n): FlowNode => ({
      id: n.id, type: 'card', position: moved.get(n.id) ?? (reset ? null : n.at) ?? auto.at.get(n.id) ?? { x: 0, y: 0 },
      data: { node: n, picked: n.id === picked, script, act: stable }, draggable: true, selectable: false, connectable: givesRef(n) || takesRef(n),
      // Size and line ends are given, not measured, so the canvas can draw at once.
      width: sizeOf(n.kind).w, height: sizeOf(n.kind).h, handles: handlesOf(n.kind),
    })),
  ], [nodes, moved, auto, picked, reset, script, stable, free, t]);

  const edges = useMemo<Edge[]>(() => {
    const byKey = new Map(nodes.map((n) => [n.key, n]));
    return nodes.flatMap((n) => n.needs.flatMap((k) => {
      const from = byKey.get(k);
      if (!from) return [];
      const busy = n.status === 'queued' || n.status === 'running';
      // A line is green once what it starts from is confirmed, amber while its end is being made or is out of date.
      const color = n.status === 'stale' || busy ? LINE[n.status] : from.status === 'confirmed' ? LINE.confirmed : LINE.waiting;
      // Lines stay faint so that the cards can be read; the ones of the card that is picked stand out.
      const mine = picked === n.id || picked === from.id;
      // A clip stands right under its opening frame, so that line runs straight down.
      const down = from.kind === 'board' && n.kind === 'shot';
      return [{ id: from.id + '>' + n.id, source: from.id, target: n.id, sourceHandle: down ? 'b' : 'r', targetHandle: down ? 't' : 'l', animated: busy,
        // The arrow head points at the card that is made from the other one, in the line's own colour.
        markerEnd: { type: MarkerType.ArrowClosed, color, width: mine ? 16 : 18, height: mine ? 16 : 18 },
        style: { stroke: color, strokeWidth: mine ? 2.5 : 1.5, opacity: mine ? 1 : picked ? 0.1 : down || n.step === 'free' ? 0.7 : 0.28 }, zIndex: mine ? 2 : 0, focusable: false, selectable: false, interactionWidth: n.step === 'free' ? 24 : 0 }];
    }));
  }, [nodes, picked]);

  // The canvas reports a drag as a set of changes; applying it to the cards as they are now gives the new positions.
  const shown = useRef(flowNodes);
  shown.current = flowNodes;
  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => {
    const before = new Map(shown.current.map((n) => [n.id, n.position]));
    const next = changes.applyTo(shown.current).filter((n) => { const p = before.get(n.id); return n.type === 'card' && p && (p.x !== n.position.x || p.y !== n.position.y); });
    if (next.length) setMoved((m) => { const out = new Map(m); for (const n of next) out.set(n.id, n.position); return out; });
  }, []);

  const save = useCallback((_: unknown, node: FlowNode) => {
    if (node.type !== 'card') return;
    setReset(false);
    void api(`/projects/${projectId}/layout`, { places: [{ id: node.id, x: node.position.x, y: node.position.y }] }).catch(() => undefined);
  }, [projectId]);

  const tidy = () => {
    setMoved(new Map());
    setReset(true);
    void api(`/projects/${projectId}/layout`, { places: [] }).catch(() => undefined);
  };
  const toggleDots = () => setDots((on) => { localStorage.setItem('video.dots', on ? 'off' : 'on'); return !on; });

  // A line drawn by hand from a picture to a node of the user's own.
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const linkable = useCallback((c: Connection | Edge) => {
    const from = byId.get(c.source), to = byId.get(c.target);
    return !!from && !!to && from.id !== to.id && givesRef(from) && takesRef(to) && !to.needs.includes(from.key);
  }, [byId]);
  const link = useCallback((c: Connection) => { void stable(`/nodes/${c.target}/refs`, { from: c.source }); }, [stable]);

  const menuAt = (e: { clientX: number; clientY: number; preventDefault: () => void }, more: { node?: Node; edge?: { from: string; to: string } } = {}) => {
    e.preventDefault();
    const at = flow.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY }) ?? { x: 0, y: 0 };
    setOpen({ is: 'menu', x: e.clientX, y: e.clientY, at: { x: Math.round(at.x), y: Math.round(at.y) }, ...more });
  };

  const settled = nodes.find((n) => n.kind === 'script')?.status === 'confirmed' && !!script?.shots;
  const entries = (m: Extract<Open, { is: 'menu' }>): (Entry | null)[] => {
    if (m.edge) return [{ label: t('menu.unlink'), icon: <Unlink size={14} />, run: () => void act(`/nodes/${m.edge!.to}/refs`, { from: m.edge!.from, remove: true }) }];
    const n = m.node;
    if (!n) {
      const need = settled ? undefined : t('menu.needScript');
      return [
        { label: t('menu.add.character'), icon: <UserPlus size={14} />, disabled: !settled, hint: need, run: () => setOpen({ is: 'script', what: 'character' }) },
        { label: t('menu.add.scene'), icon: <MapPin size={14} />, disabled: !settled, hint: need, run: () => setOpen({ is: 'script', what: 'scene' }) },
        { label: t('menu.add.shot'), icon: <Clapperboard size={14} />, disabled: !settled, hint: need, run: () => setOpen({ is: 'script', what: 'shot' }) },
        null,
        { label: t('menu.add.free_image'), icon: <ImagePlus size={14} />, run: () => setOpen({ is: 'free', kind: 'free_image', at: m.at }) },
        { label: t('menu.add.free_video'), icon: <Video size={14} />, run: () => setOpen({ is: 'free', kind: 'free_video', at: m.at }) },
        { label: t('menu.add.note'), icon: <StickyNote size={14} />, run: () => setOpen({ is: 'free', kind: 'note', at: m.at }) },
        null,
        { label: t('canvas.tidy'), icon: <Wand2 size={14} />, run: tidy },
        { label: t(dots ? 'menu.dotsOff' : 'menu.dotsOn'), icon: <Grip size={14} />, run: toggleDots },
      ];
    }
    const busy = n.status === 'queued' || n.status === 'running';
    const made = !!n.version;
    const isFree = n.step === 'free';
    const out: (Entry | null)[] = [];
    if (n.kind !== 'note') {
      if (n.price !== null && !busy && n.status !== 'waiting') out.push({ label: t(made ? 'node.again' : 'node.make', { n: money(n.price) }), icon: <RefreshCw size={14} />, run: () => void act(`/nodes/${n.id}/run`, {}) });
      if (made && !busy) out.push({ label: t('menu.againWith'), icon: <MessageSquarePlus size={14} />, run: () => pick(n.id) });
      if ((n.status === 'review' || n.status === 'stale') && made) out.push({ label: t(n.status === 'stale' ? 'node.keep' : 'node.confirm'), icon: <Check size={14} />, run: () => void act(`/nodes/${n.id}/confirm`) });
      if (PICTURE_KINDS.includes(n.kind) && !busy && n.status !== 'waiting') out.push({ label: t('own.button'), icon: <ImageUp size={14} />, run: () => own(n) });
      if (['character_design', 'scene_main', 'board', 'shot'].includes(n.kind) && settled) out.push({ label: t('edit.words'), icon: <Pencil size={14} />, run: () => pick(n.id) });
      if (n.kind === 'script' && made && !busy) out.push({ label: t('edit.button'), icon: <Pencil size={14} />, run: edit });
      if (n.versions > 1) out.push({ label: t('node.history', { n: n.versions }), icon: <History size={14} />, run: () => history(n) });
    }
    if (isFree) {
      if (out.length) out.push(null);
      out.push({ label: t('menu.edit'), icon: <Pencil size={14} />, disabled: busy, run: () => setOpen({ is: 'free', kind: n.kind, node: n.id }) });
      if (takesRef(n)) out.push({ label: t('menu.refs'), icon: <Link2 size={14} />, hint: n.needs.length ? String(n.needs.length) : undefined, disabled: busy, run: () => setOpen({ is: 'refs', node: n.id }) });
      if (n.kind === 'free_image' && made) out.push({ label: t('menu.give'), icon: <Send size={14} />, run: () => setOpen({ is: 'give', node: n.id }) });
      if (n.kind === 'free_video') out.push({ label: t(n.extra ? 'menu.placed' : 'menu.place'), icon: <Film size={14} />, run: () => setOpen({ is: 'place', node: n.id }) });
    }
    if ((PICTURE_KINDS.includes(n.kind) || CLIP_KINDS.includes(n.kind)) && n.status !== 'waiting') {
      out.push(null, { label: t('menu.copy'), icon: n.kind === 'shot' || n.kind === 'free_video' ? <Video size={14} /> : <Copy size={14} />, run: () => {
        const p = shown.current.find((x) => x.id === n.id)?.position ?? m.at;
        void act(`/nodes/${n.id}/copy`, { x: p.x + 60, y: p.y + 60 });
      } });
    }
    const [what] = n.key.split(':');
    if (isFree || ['char', 'scene', 'shot'].includes(what)) {
      out.push(null, { label: t(isFree ? 'menu.remove' : (('menu.remove.' + what) as Key)), icon: <Trash2 size={14} />, danger: true, disabled: !isFree && !settled, run: () => setOpen({ is: 'remove', node: n.id }) });
    }
    return out.length ? out : [{ label: nameOf(t, n), icon: <Image size={14} />, disabled: true, run: () => undefined }];
  };
  const target = open && 'node' in open && typeof open.node === 'string' ? byId.get(open.node) : undefined;

  return (
    <>
    <ReactFlow nodes={flowNodes} edges={edges} nodeTypes={TYPES} onNodesChange={onNodesChange} onNodeDragStop={save}
      onInit={(f) => { flow.current = f; }} onConnect={link} isValidConnection={linkable}
      // Without a click handler the canvas takes lines out of reach of the pointer, and the right button would not find them.
      onEdgeClick={() => undefined}
      onPaneContextMenu={(e) => menuAt(e)}
      onNodeContextMenu={(e, n) => { if (n.type === 'card') menuAt(e, { node: (n.data as CardData).node }); else e.preventDefault(); }}
      onEdgeContextMenu={(e, edge) => { const to = byId.get(edge.target); if (to && takesRef(to)) menuAt(e, { edge: { from: edge.source, to: edge.target } }); else e.preventDefault(); }}
      onNodeClick={(_, n) => { if (n.type === 'card') pick(n.id === picked ? null : n.id); }} onPaneClick={() => pick(null)}
      forceColorMode="dark" fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }} minZoom={0.08} maxZoom={2}
      nodesConnectable elementsSelectable={false} deleteKeyCode={null} proOptions={{ hideAttribution: true }}
      style={{ background: 'var(--bg)' }}>
      {dots && <Background color="var(--dot)" gap={24} size={1.3} />}
      <Controls showInteractive={false} position="bottom-left">
        <button type="button" className="react-flow__controls-button" onClick={tidy} title={t('canvas.tidy')} aria-label={t('canvas.tidy')}><Wand2 size={14} /></button>
        <button type="button" className="react-flow__controls-button" onClick={toggleDots} aria-pressed={dots} title={t(dots ? 'menu.dotsOff' : 'menu.dotsOn')} aria-label={t(dots ? 'menu.dotsOff' : 'menu.dotsOn')}><Grip size={14} style={{ opacity: dots ? 1 : 0.45 }} /></button>
      </Controls>
      <MiniMap pannable zoomable position="bottom-right" style={{ background: 'var(--panel)' }} maskColor="rgba(0,0,0,0.5)"
        nodeColor={(n) => (n.type === 'card' ? LINE[(n.data as CardData).node.status] : 'transparent')} nodeStrokeWidth={0} />
    </ReactFlow>
    {open?.is === 'menu' && <Menu x={open.x} y={open.y} entries={entries(open)} close={shut} />}
    {open?.is === 'script' && script && <AddToScript what={open.what} projectId={projectId} script={script} close={shut} done={reload} />}
    {open?.is === 'free' && <FreeForm kind={open.kind} node={open.node ? byId.get(open.node) : undefined} projectId={projectId} at={open.at} close={shut} done={reload} />}
    {open?.is === 'refs' && target && <Refs node={target} nodes={nodes} close={shut} done={reload} />}
    {open?.is === 'give' && target && <Give node={target} nodes={nodes} close={shut} done={reload} />}
    {open?.is === 'place' && target && <Place node={target} script={script} close={shut} done={reload} />}
    {open?.is === 'remove' && target && <Remove node={target} nodes={nodes} close={shut} done={reload} />}
    </>
  );
}
