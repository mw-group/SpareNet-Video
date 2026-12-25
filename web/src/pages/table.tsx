// The one list used on every admin page: taller rows, a search box, sorting by a column, and pages.
// It works on the rows it was given (the server sends a few hundred at most), so nothing is asked again.

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Download, Search } from 'lucide-react';
import { isValidElement, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { cx, inputClass } from '../ui';

/** What a cell says, as plain text: for searching and for sorting. */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return '';
}

/** What a cell is worth when sorting: amounts and plain numbers as numbers, dates as times, the rest as words. */
function worth(text: string): number | string {
  const s = text.trim();
  if (/^[+-]?\$?[\d,]+(\.\d+)?%?$/.test(s)) return Number(s.replace(/[$,%]/g, ''));
  if (/^\d{4}[/-]\d{1,2}[/-]\d{1,2}/.test(s) || /^\d{1,2}\/\d{1,2}\/\d{4}/.test(s)) { const at = Date.parse(s.replace(/-/g, '/')); if (!Number.isNaN(at)) return at; }
  return s.toLowerCase();
}

const SIZES = [20, 50, 100];

/** Hands the rows to the browser as a file a spreadsheet opens: what is found and sorted, every page of it. */
function save(head: string[], lines: string[][]) {
  // A cell that starts like a formula is kept as text, so that opening the file runs nothing.
  const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) && !/^[+-]?\$?[\d,.]+%?$/.test(v) ? "'" + v : v; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const text = [head, ...lines].map((r) => r.map(cell).join(',')).join('\r\n');
  // The mark at the start tells a spreadsheet the file is UTF-8.
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `export-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  const { t } = useT();
  const [find, setFind] = useState('');
  const [by, setBy] = useState<{ col: number; down: boolean } | null>(null);
  const [size, setSize] = useState(20);
  const [page, setPage] = useState(0);
  const texts = useMemo(() => rows.map((r) => r.map(textOf)), [rows]);
  const order = useMemo(() => {
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let list = rows.map((_, i) => i).filter((i) => words.every((w) => texts[i]!.some((c) => c.toLowerCase().includes(w))));
    if (by) {
      const worths = new Map(list.map((i) => [i, worth(texts[i]![by.col] ?? '')]));
      list = [...list].sort((a, b) => {
        const x = worths.get(a)!, y = worths.get(b)!;
        // Empty cells go last whichever way the column is sorted.
        if (x === '' || y === '') return x === y ? a - b : x === '' ? 1 : -1;
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return (by.down ? -c : c) || a - b;
      });
    }
    return list;
  }, [rows, texts, find, by]);
  const pages = Math.max(1, Math.ceil(order.length / size));
  const at = Math.min(page, pages - 1);
  useEffect(() => { setPage(0); }, [find, by, size]);
  if (!rows.length) return <p className="py-6 text-sm text-mute">{empty}</p>;
  const sortBy = (col: number) => setBy((now) => (now?.col !== col ? { col, down: false } : now.down ? null : { col, down: true }));
  const step = 'inline-flex h-8 w-8 items-center justify-center rounded-full text-dim hover:bg-soft hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent';
  // The pages offered: the first, the last, and the ones around the current one.
  const near = [...new Set([0, at - 1, at, at + 1, pages - 1])].filter((p) => p >= 0 && p < pages).sort((a, b) => a - b);
  return (
    <div>
      <div className="mb-2 flex items-center justify-end gap-2">
        <button type="button" onClick={() => { const cols = head.map((h, i) => (h ? i : -1)).filter((i) => i >= 0); save(cols.map((i) => head[i]!), order.map((r) => cols.map((i) => texts[r]![i] ?? ''))); }} title={t('table.csv')} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs text-dim hover:bg-soft hover:text-ink"><Download size={14} />CSV</button>
        <label className="relative block w-64">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mute" aria-hidden />
          <input className={cx(inputClass, 'h-9 py-1 pl-8')} type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('table.find')} aria-label={t('table.find')} />
        </label>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-left text-sm">
          <thead className="bg-soft text-xs text-dim">
            <tr>
              {head.map((h, i) => (
                <th key={i} scope="col" aria-sort={by?.col === i ? (by.down ? 'descending' : 'ascending') : undefined} className="h-11 px-4 font-medium whitespace-nowrap">
                  {h ? (
                    <button type="button" onClick={() => sortBy(i)} title={t('table.sort')} className={cx('inline-flex items-center gap-1 hover:text-ink', by?.col === i && 'text-ink')}>
                      {h}{by?.col === i ? (by.down ? <ArrowDown size={13} /> : <ArrowUp size={13} />) : <ChevronsUpDown size={13} className="opacity-40" />}
                    </button>
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.slice(at * size, at * size + size).map((i) => <tr key={i} className="h-12 border-t border-line hover:bg-soft/40">{rows[i]!.map((c, j) => <td key={j} className="px-4 py-2 align-middle">{c}</td>)}</tr>)}
            {!order.length && <tr><td colSpan={head.length} className="h-24 px-4 text-center text-sm text-mute">{t('table.noMatch')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-dim">
        <span className="tabular-nums">{t('table.count', { n: order.length, page: at + 1, pages })}</span>
        <div className="flex items-center gap-1">
          <label className="mr-2 flex items-center gap-1.5">{t('table.size')}
            <select value={size} onChange={(e) => setSize(Number(e.target.value))} className="h-8 rounded-lg border border-line bg-panel px-2 text-ink">
              {SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button type="button" className={step} disabled={at === 0} onClick={() => setPage(at - 1)} aria-label={t('table.prev')} title={t('table.prev')}><ChevronLeft size={16} /></button>
          {near.map((p, k) => (
            <span key={p} className="flex items-center">
              {k > 0 && p - near[k - 1]! > 1 && <span className="px-1 text-mute">…</span>}
              <button type="button" aria-current={p === at ? 'page' : undefined} onClick={() => setPage(p)} className={cx('h-8 min-w-8 rounded-full px-2 tabular-nums', p === at ? 'bg-pri text-pri-ink' : 'hover:bg-soft hover:text-ink')}>{p + 1}</button>
            </span>
          ))}
          <button type="button" className={step} disabled={at >= pages - 1} onClick={() => setPage(at + 1)} aria-label={t('table.next')} title={t('table.next')}><ChevronRight size={16} /></button>
        </div>
      </div>
    </div>
  );
}
