import { useEffect, useRef, useState } from 'preact/hooks';
import { addTask, exportData, planTomorrow, repeatEntry, runCapture, startCategory, stopTimer, togglePause } from '../actions';
import type { Store } from '../core/state';
import { parseCapture, type ParsedCapture } from '../core/parse';
import { fmtPlanDay, parseTask, todayKey } from '../core/tasks';
import { findOverlaps, fmtDuration, fmtTime, fmtWhen, isPaused } from '../core/time';
import { catColor, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon, type IconName } from './icons';
import { useModal } from './dialog';
import { toggleTheme } from './theme';
import { addEntryDefaults } from './Timeline';
import { ui } from './ui-state';

/**
 * The capture bar. Type a sentence ("reading Atomic Habits 45m ago #book") and the
 * bar shows exactly what it understood before anything is saved. Empty, it lists commands.
 * The same bar searches past activities, so it replaces a separate search screen.
 */

interface Item {
  id: string;
  group: string;
  label: string;
  sub?: string;
  icon?: IconName;
  swatch?: string;
  warn?: boolean;
  run: () => void;
}

function describeCapture(p: ParsedCapture, s: Store, now: number): { label: string; sub: string; warn: boolean } {
  const cat = s.category(p.categoryId);
  const name = p.title || cat?.name || 'Untitled';
  const bits: string[] = [];
  if (cat && p.title) bits.push(cat.name);
  if (p.tags.length) bits.push(p.tags.map((t) => `#${t}`).join(' '));
  let label: string;
  let warn = false;
  if (p.kind === 'log') {
    const end = p.end ?? now;
    label = `Log “${name}”`;
    bits.unshift(`${fmtTime(p.start)}–${fmtTime(end)} · ${fmtDuration(end - p.start)}`);
    const ov = findOverlaps(s.entries(), { id: '', start: p.start, end }, now);
    if (ov.length) {
      warn = true;
      bits.push(`overlaps ${entryName(ov[0].entry)}`);
    }
  } else {
    const back = now - p.start;
    label = `Start “${name}”`;
    bits.unshift(back > 60_000 ? `since ${fmtTime(p.start)} (${fmtDuration(back)} ago)` : 'starts now');
    const cur = s.running();
    if (cur) bits.push(`switches from ${entryName(cur)}`);
  }
  return { label, sub: bits.join(' · '), warn };
}

function buildItems(text: string, s: Store, now: number, done: () => void): Item[] {
  const q = text.trim();
  const lower = q.toLowerCase();
  const running = s.running();
  const go = (fn: () => void) => () => {
    done();
    fn();
  };
  const items: Item[] = [];

  if (q) {
    const p = parseCapture(q, s.categories(), now);
    const d = describeCapture(p, s, now);
    const timer: Item = {
      id: 'capture', group: 'Capture', label: d.label, sub: d.sub, icon: p.kind === 'log' ? 'clock' : 'play', warn: d.warn,
      swatch: catColor(s.category(p.categoryId)), run: go(() => runCapture(p)),
    };

    // The same line can also become a task. Starting it with “todo” (or “+”) makes the task the first choice.
    const wantsTask = /^(todo|to-do|task|\+)\s*:?\s+/i.test(q);
    const task = parseTask(q.replace(/^(todo|to-do|task|\+)\s*:?\s+/i, ''), s.categories(), now, null);
    const taskItem: Item | null = task.title
      ? {
          id: 'task', group: 'Capture', label: `Add task “${task.title}”`, icon: 'plan',
          sub: [task.dayGiven ? fmtPlanDay(task.day, now) : 'Inbox', ...task.understood.filter((u) => u !== fmtPlanDay(task.day, now))].join(' · '),
          swatch: catColor(s.category(task.categoryId)),
          run: go(() => {
            const t = addTask({ title: task.title, categoryId: task.categoryId, tags: task.tags, day: task.day, estimate: task.estimate, priority: task.priority, repeat: task.repeat });
            if (t) ui.toast(`Added to ${fmtPlanDay(t.day, Date.now())}`, { label: 'View', run: () => ui.set({ view: 'plan', ...(t.day ? { planDay: t.day } : {}) }) });
          }),
        }
      : null;
    if (wantsTask && taskItem) items.push(taskItem, timer);
    else items.push(timer, ...(taskItem ? [taskItem] : []));
  }

  const commands: Item[] = [];
  if (running) {
    commands.push({ id: 'stop', group: 'Timer', label: 'Stop and save', sub: entryName(running), icon: 'stop', run: go(() => stopTimer()) });
    commands.push({ id: 'pause', group: 'Timer', label: isPaused(running) ? 'Resume' : 'Pause', icon: isPaused(running) ? 'play' : 'pause', run: go(togglePause) });
    commands.push({ id: 'focus', group: 'Timer', label: 'Focus mode', icon: 'focus', run: go(() => ui.set({ focus: true })) });
  }
  commands.push(
    { id: 'today', group: 'Go to', label: 'Today', icon: 'today', run: go(() => ui.set({ view: 'today' })) },
    { id: 'plan', group: 'Go to', label: 'Plan', icon: 'plan', run: go(() => ui.set({ view: 'plan' })) },
    { id: 'tomorrow', group: 'Actions', label: 'Plan tomorrow', icon: 'plan', run: go(planTomorrow) },
    { id: 'newtask', group: 'Actions', label: 'New task…', icon: 'plus', run: go(() => ui.openTask('new', { day: todayKey(now) })) },
    { id: 'log', group: 'Go to', label: 'Log', icon: 'log', run: go(() => ui.set({ view: 'log' })) },
    { id: 'add', group: 'Actions', label: 'Add an entry by hand', icon: 'plus', run: go(() => ui.openNew(addEntryDefaults(now))) },
    { id: 'insights', group: 'Go to', label: 'Insights', icon: 'chart', run: go(() => ui.set({ view: 'insights' })) },
    { id: 'week', group: 'Go to', label: 'This week in review', icon: 'chart', run: go(() => ui.set({ view: 'insights', report: { mode: 'week', anchor: Date.now() } })) },
    { id: 'goal', group: 'Actions', label: 'New goal…', icon: 'target', run: go(() => ui.openGoal('new')) },
    { id: 'cats', group: 'Actions', label: 'Manage categories and fields', icon: 'tune', run: go(() => ui.openCategories(running?.categoryId ?? 'new')) },
    { id: 'newcat', group: 'Actions', label: 'New category…', icon: 'plus', run: go(() => ui.openCategories('new')) },
    { id: 'theme', group: 'Actions', label: ui.state.dark ? 'Switch to light theme' : 'Switch to dark theme', icon: ui.state.dark ? 'sun' : 'moon', run: go(toggleTheme) },
    { id: 'csv', group: 'Actions', label: 'Export as CSV', icon: 'download', run: go(() => void exportData('csv')) },
    { id: 'json', group: 'Actions', label: 'Export as JSON', icon: 'download', run: go(() => void exportData('json')) },
    { id: 'keys', group: 'Actions', label: 'Keyboard shortcuts', icon: 'keyboard', run: go(() => ui.set({ shortcuts: true })) },
  );
  if (s.hasSamples()) commands.push({ id: 'sample', group: 'Actions', label: 'Clear sample day', icon: 'trash', run: go(() => s.clearSample(Date.now())) });

  if (!q) {
    const last = new Map<string, number>();
    for (const e of s.entries()) if (e.categoryId) last.set(e.categoryId, Math.max(last.get(e.categoryId) ?? 0, e.start));
    const cats = [...s.categories()].sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0) || a.name.localeCompare(b.name)).slice(0, 5);
    const starts: Item[] = cats.map((c) => ({
      id: `start-${c.id}`, group: running ? 'Switch to' : 'Start', label: c.name, swatch: catColor(c), run: go(() => startCategory(c)),
    }));
    return [...commands.filter((c) => c.group === 'Timer'), ...starts, ...commands.filter((c) => c.group !== 'Timer')];
  }

  // past activities that match, to start again
  const seen = new Set<string>();
  const past: Item[] = [];
  for (const e of [...s.entries()].filter((x) => x.end !== null).sort((a, b) => b.start - a.start)) {
    const cat = s.category(e.categoryId);
    if (!`${e.title} ${cat?.name ?? ''}`.toLowerCase().includes(lower)) continue;
    const key = `${e.title.trim().toLowerCase()}|${e.categoryId ?? ''}`;
    if (seen.has(key) || !(e.title.trim() || e.categoryId)) continue;
    seen.add(key);
    past.push({
      id: `again-${e.id}`, group: 'Start again', label: entryName(e), sub: [cat && e.title ? cat.name : '', fmtWhen(e.start, Date.now())].filter(Boolean).join(' · '),
      swatch: catColor(cat), icon: 'repeat', run: go(() => repeatEntry(e)),
    });
    if (past.length >= 4) break;
  }
  const matching = commands.filter((c) => `${c.label} ${c.sub ?? ''}`.toLowerCase().includes(lower));
  return [...items, ...past, ...matching];
}

function PaletteDialog() {
  const s = useData();
  const now = useNow(30_000);
  const close = () => ui.set({ palette: false });
  const m = useModal(close);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const items = buildItems(text, s, now, close);
  const safe = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => {
    document.getElementById(`pal-o${safe}`)?.scrollIntoView({ block: 'nearest' });
  }, [safe, items.length]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((safe + 1) % Math.max(1, items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((safe - 1 + items.length) % Math.max(1, items.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[safe]?.run();
    }
  };

  let lastGroup = '';
  return (
    <dialog class="palette" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-label="Capture and commands">
      <div class="pal-box">
        <div class="pal-input">
          <Icon name={text.trim() ? 'sparkle' : 'search'} size={18} />
          <input
            ref={input} id="pal-input" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"
            aria-activedescendant={items.length ? `pal-o${safe}` : undefined} aria-label="Capture, search or run a command"
            autocomplete="off" spellcheck={false} autoFocus maxLength={200} value={text}
            placeholder="Reading Atomic Habits 45m ago #book"
            onInput={(e) => {
              setText(e.currentTarget.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>
        <ul class="pal-list" id="pal-list" role="listbox" aria-label="Results">
          {items.map((it, i) => {
            const header = it.group !== lastGroup;
            lastGroup = it.group;
            return (
              <li key={it.id} role="presentation" class="pal-li">
                {header && <div class="pal-group" aria-hidden="true">{it.group}</div>}
                <div
                  id={`pal-o${i}`} role="option" aria-selected={i === safe} class={`pal-opt${it.warn ? ' warn' : ''}`}
                  onMouseMove={() => i !== safe && setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    it.run();
                  }}
                >
                  {it.swatch ? <span class="swatch" style={{ background: it.swatch }} /> : it.icon ? <Icon name={it.icon} size={16} /> : null}
                  <span class="pal-text">
                    <span class="pal-main">{it.label}</span>
                    {it.sub && <span class="pal-sub">{it.sub}</span>}
                  </span>
                  {i === safe && <kbd class="pal-enter">↵</kbd>}
                </div>
              </li>
            );
          })}
          {!items.length && <li class="pal-empty">Nothing matches.</li>}
        </ul>
        <p class="pal-foot">
          Try “meeting 9:30-10:15”, “run 30m @exercise”, or “deep work since 9”. Start with “todo” to add a task, like “todo call dentist tomorrow 30m”.
        </p>
      </div>
    </dialog>
  );
}

export function Palette() {
  const { palette } = useUi();
  return palette ? <PaletteDialog /> : null;
}
