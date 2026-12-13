import { t } from '../i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { addProject, addTask, captureToInbox, clearSampleDay, exportData, planTomorrow, repeatEntry, runCapture, startCategory, stopTimer, togglePause } from '../actions';
import type { Store } from '../core/state';
import { parseCapture, type ParsedCapture } from '../core/parse';
import { fmtPlanDay, parseTask, todayKey } from '../core/tasks';
import { matchProject } from '../core/projects';
import { findOverlaps, fmtDuration, fmtTime, fmtWhen, isPaused } from '../core/time';
import { catColor, entryName } from './helpers';
import { useData, useNow, useUi } from './hooks';
import { Icon, type IconName } from './icons';
import { useModal } from './dialog';
import { toggleTheme } from './theme';
import { addEntryDefaults } from './Timeline';
import { ui } from './ui-state';
import { openVoice } from './voice';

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
  const name = p.title || cat?.name || t('Untitled');
  const bits: string[] = [];
  if (cat && p.title) bits.push(cat.name);
  if (p.tags.length) bits.push(p.tags.map((tsk) => `#${tsk}`).join(' '));
  let label: string;
  let warn = false;
  if (p.kind === 'log') {
    const end = p.end ?? now;
    label = t('Log “{name}”', { name });
    bits.unshift(`${fmtTime(p.start)}–${fmtTime(end)} · ${fmtDuration(end - p.start)}`);
    const ov = findOverlaps(s.entries(), { id: '', start: p.start, end }, now);
    if (ov.length) {
      warn = true;
      bits.push(`overlaps ${entryName(ov[0].entry)}`);
    }
  } else {
    const back = now - p.start;
    label = t('Start “{name}”', { name });
    bits.unshift(back > 60_000 ? `since ${fmtTime(p.start)} (${fmtDuration(back)} ago)` : 'starts now');
    const cur = s.running();
    if (cur) bits.push(t('switches from {name}', { name: entryName(cur) }));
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
    // "+project" ties a timer to a project. It is only taken out of the text when it names a real one.
    const pm = /(^|\s)\+(?:"([^"]+)"|([\p{L}\p{N}_-]+))/u.exec(q);
    const proj = pm ? matchProject(pm[2] ?? pm[3], s.projects()) : null;
    const timerText = pm && proj ? q.replace(pm[0], pm[1]).trim() : q;
    const p = parseCapture(timerText, s.categories(), now);
    const d = describeCapture(p, s, now);
    const timer: Item = {
      id: 'capture', group: t('Capture'), label: d.label, sub: d.sub, icon: p.kind === 'log' ? 'clock' : 'play', warn: d.warn,
      swatch: catColor(s.category(p.categoryId)), run: go(() => runCapture(p, proj?.id)),
    };
    if (proj) timer.sub = `${d.sub ? d.sub + ' · ' : ''}+${proj.name}`;

    // The same line can also become a task. Starting it with “todo” (or “+”) makes the task the first choice.
    const wantsTask = /^(todo|to-do|task|\+)\s*:?\s+/i.test(q);
    const task = parseTask(q.replace(/^(todo|to-do|task|\+)\s*:?\s+/i, ''), s.categories(), now, null, s.projects());
    const taskItem: Item | null = task.title
      ? {
          id: 'task', group: t('Capture'), label: t('Add task “{title}”', { title: task.title }), icon: 'plan',
          sub: [task.dayGiven ? fmtPlanDay(task.day, now) : 'Inbox', ...task.understood.filter((u) => u !== fmtPlanDay(task.day, now))].join(' · '),
          swatch: catColor(s.category(task.categoryId)),
          run: go(() => {
            const tsk = addTask({ title: task.title, categoryId: task.categoryId, tags: task.tags, day: task.day, estimate: task.estimate, at: task.at, priority: task.priority, repeat: task.repeat, projectId: task.projectId, newProject: task.newProject });
            if (tsk) ui.toast(t('Added to {fmtPlanDay}', { fmtPlanDay: fmtPlanDay(tsk.day, Date.now()) }), { label: t('View'), run: () => ui.set({ view: 'plan', ...(tsk.day ? { planDay: tsk.day } : {}) }) });
          }),
        }
      : null;
    const remember: Item = { id: 'inbox', group: t('Capture'), label: t('Remember “{q}” for later', { q }), sub: t('Saved to your inbox. Place it in your day when you know when'), icon: 'plus', run: go(() => { captureToInbox(q, 'earlier'); }) };
    if (wantsTask && taskItem) items.push(taskItem, timer);
    else items.push(timer, ...(taskItem ? [taskItem] : []));
    items.push(remember);
  }

  const commands: Item[] = [];
  if (running) {
    commands.push({ id: 'stop', group: t('Timer'), label: t('Stop and save'), sub: entryName(running), icon: 'stop', run: go(() => stopTimer()) });
    commands.push({ id: 'pause', group: t('Timer'), label: isPaused(running) ? t('Resume') : t('Pause'), icon: isPaused(running) ? 'play' : 'pause', run: go(togglePause) });
    commands.push({ id: 'focus', group: t('Timer'), label: t('Focus mode'), icon: 'focus', run: go(() => ui.set({ focus: true })) });
  }
  commands.push(
    { id: 'today', group: t('Go to'), label: t('Today'), icon: 'today', run: go(() => ui.set({ view: 'today' })) },
    { id: 'plan', group: t('Go to'), label: t('Plan'), icon: 'plan', run: go(() => ui.set({ view: 'plan' })) },
    { id: 'projects', group: t('Go to'), label: t('Projects'), icon: 'folder', run: go(() => ui.openProject(null)) },
    { id: 'newproject', group: t('Actions'), label: q ? t('New project “{replace}”', { replace: q.replace(/^(project|proj)\s+/i, '') }) : t('New project…'), icon: 'folder', run: go(() => { const n = q.replace(/^(project|proj)\s+/i, '').trim(); if (n) { const p = addProject(n); if (p) ui.openProject(p.id); } else ui.openProjectEditor('new'); }) },
    ...s.projects().filter((p) => p.status !== 'done').map((p) => ({ id: `proj-${p.id}`, group: t('Projects'), label: p.name, icon: 'folder' as const, swatch: catColor(s.category(p.categoryId)), run: go(() => ui.openProject(p.id)) })),
    { id: 'tomorrow', group: t('Actions'), label: t('Plan tomorrow'), icon: 'plan', run: go(planTomorrow) },
    { id: 'newtask', group: t('Actions'), label: t('New task…'), icon: 'plus', run: go(() => ui.openTask('new', { day: todayKey(now) })) },
    { id: 'log', group: t('Go to'), label: t('Log'), icon: 'log', run: go(() => ui.set({ view: 'log' })) },
    { id: 'recall', group: t('Actions'), label: q ? t('Recall my day: “{q}”', { q }) : t('Recall my day…'), sub: t('Describe what happened and get a proposed timeline'), icon: 'clock', run: go(() => ui.openReconstruct(ui.state.day, q || undefined)) },
    { id: 'add', group: t('Actions'), label: t('Add an entry by hand'), icon: 'plus', run: go(() => ui.openNew(addEntryDefaults(now))) },
    { id: 'insights', group: t('Go to'), label: t('Insights'), icon: 'chart', run: go(() => ui.set({ view: 'insights' })) },
    { id: 'week', group: t('Go to'), label: t('This week in review'), icon: 'chart', run: go(() => ui.set({ view: 'insights', report: { mode: 'week', anchor: Date.now() } })) },
    { id: 'goal', group: t('Actions'), label: t('New goal…'), icon: 'target', run: go(() => ui.openGoal('new')) },
    { id: 'voice', group: t('Actions'), label: t('Say what I’m doing'), sub: t('Speak or type: “start reading”, “pause”, “I’m done”'), icon: 'mic', run: go(() => openVoice()) },
    { id: 'myday', group: t('Actions'), label: t('When my day starts…'), sub: t('For late nights: let the small hours belong to the evening before'), icon: 'moon', run: go(() => ui.openMyDay('day')) },
    { id: 'acts', group: t('Actions'), label: t('Activity library'), sub: t('Name what you do often: spellings, category, usual length, rest'), icon: 'tune', run: go(() => ui.openMyDay('activities')) },
    { id: 'cats', group: t('Actions'), label: t('Manage categories and fields'), icon: 'tune', run: go(() => ui.openCategories(running?.categoryId ?? 'new')) },
    { id: 'newcat', group: t('Actions'), label: t('New category…'), icon: 'plus', run: go(() => ui.openCategories('new')) },
    { id: 'theme', group: t('Actions'), label: ui.state.dark ? t('Switch to light theme') : t('Switch to dark theme'), icon: ui.state.dark ? 'sun' : 'moon', run: go(toggleTheme) },
    { id: 'backup', group: t('Actions'), label: t('Back up or restore my data…'), sub: t('Save everything to a file, or bring a file in safely'), icon: 'download', run: go(() => ui.openMyDay('data')) },
    { id: 'csv', group: t('Actions'), label: t('Export as CSV'), icon: 'download', run: go(() => void exportData('csv')) },
    { id: 'json', group: t('Actions'), label: t('Save a backup (JSON)'), icon: 'download', run: go(() => void exportData('json')) },
    { id: 'keys', group: t('Actions'), label: t('Keyboard shortcuts'), icon: 'keyboard', run: go(() => ui.set({ shortcuts: true })) },
  );
  if (s.hasSamples()) commands.push({ id: 'sample', group: t('Actions'), label: t('Clear sample day'), icon: 'trash', run: go(() => clearSampleDay()) });

  if (!q) {
    const last = new Map<string, number>();
    for (const e of s.entries()) if (e.categoryId) last.set(e.categoryId, Math.max(last.get(e.categoryId) ?? 0, e.start));
    const cats = [...s.categories()].sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0) || a.name.localeCompare(b.name)).slice(0, 5);
    const starts: Item[] = cats.map((c) => ({
      id: `start-${c.id}`, group: running ? t('Switch to') : t('Start'), label: c.name, swatch: catColor(c), run: go(() => startCategory(c)),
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
      id: `again-${e.id}`, group: t('Start again'), label: entryName(e), sub: [cat && e.title ? cat.name : '', fmtWhen(e.start, Date.now())].filter(Boolean).join(' · '),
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
    <dialog class="palette" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-label={t('Capture and commands')}>
      <div class="pal-box">
        <div class="pal-input">
          <Icon name={text.trim() ? 'sparkle' : 'search'} size={18} />
          <input
            ref={input} id="pal-input" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"
            aria-activedescendant={items.length ? `pal-o${safe}` : undefined} aria-label={t('Capture, search or run a command')}
            autocomplete="off" spellcheck={false} autoFocus maxLength={200} value={text}
            placeholder={t('Reading Atomic Habits 45m ago #book')}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd>{t('Esc')}</kbd>
        </div>
        <ul class="pal-list" id="pal-list" role="listbox" aria-label={t('Results')}>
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
          {!items.length && <li class="pal-empty">{t('Nothing matches.')}</li>}
        </ul>
        <p class="pal-foot">
          {t('Try “meeting 9:30-10:15”, “run 30m @exercise”, or “deep work since 9”. Start with “todo” to add a task, like “todo call dentist tomorrow 30m”.')}
        </p>
      </div>
    </dialog>
  );
}

export function Palette() {
  const { palette } = useUi();
  return palette ? <PaletteDialog /> : null;
}
