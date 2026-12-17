import { T, t, tn } from '../i18n';
import { qualityNotes, type QualityNote, type TrackingQuality } from '../core/quality';
import { AREAS, type Insight, type InsightArea, type InsightLink } from '../core/smartinsights';
import { HOUR, fmtDuration } from '../core/time';
import { Icon } from './icons';
import { ui } from './ui-state';

/** Insight cards, the tracking-quality note, and where each link inside them leads. */

const AREA_LABEL: Record<InsightArea, string> = {
  awareness: T('Time awareness'),
  patterns: T('Patterns'),
  habits: T('Habits'),
  goals: T('Goals'),
  opportunities: T('Opportunities'),
};

export const areaLabel = (a: InsightArea): string => t(AREA_LABEL[a]);
export { AREAS };

export function openLink(link: InsightLink): void {
  const r = ui.state.report;
  switch (link.kind) {
    case 'activity': ui.set({ report: { ...r, tab: 'time', activity: link.key, focus: null } }); break;
    case 'category': ui.set({ report: { ...r, tab: 'time', focus: link.id ?? 'none', activity: null } }); break;
    case 'tab': ui.set({ report: { ...r, tab: link.tab } }); break;
    case 'project': ui.openProject(link.id); break;
    case 'goal': ui.openGoal(link.id); break;
    case 'task': ui.openTask(link.id); break;
    case 'entry': ui.openEntry({ id: link.id }); break;
    case 'plan': ui.set({ view: 'plan' }); break;
  }
}

function Body({ i }: { i: Insight }) {
  return (
    <div class="ibody">
      <p class="iwhy"><strong>{t('Why it matters')}</strong> {i.why}</p>
      {i.evidence.length > 0 && (
        <dl class="iev" aria-label={t('The data behind it')}>
          {i.evidence.map((e) => <div key={e.label}><dt>{e.label}</dt><dd>{e.value}</dd></div>)}
        </dl>
      )}
      {i.compared && <p class="icmp">{i.compared}</p>}
      {i.suggestion && <p class="isug"><Icon name="sparkle" size={14} /> <span><strong>{t('A possible next step')}</strong> {i.suggestion}</span></p>}
    </div>
  );
}

export function InsightCard({ i, featured = false }: { i: Insight; featured?: boolean }) {
  return (
    <article class={`icard ${i.tone}${featured ? ' featured' : ''}`}>
      <header class="ihead">
        <span class="ichip">{areaLabel(i.area)}</span>
        {i.tentative && <span class="ichip early" title={t('The data only just clears the bar for saying this. It may change as you track more.')}>{t('Early signal')}</span>}
      </header>
      <h4 class="iobs">{i.observed}</h4>
      {featured ? <Body i={i} /> : (
        <details class="imore">
          <summary>{t('Why, and the data')}</summary>
          <Body i={i} />
        </details>
      )}
      {i.links.length > 0 && (
        <div class="ilinks">
          {i.links.map((l) => <button key={l.label} type="button" class="btn sm ghost" onClick={() => openLink(l.link)}>{l.label} <Icon name="right" size={13} /></button>)}
        </div>
      )}
    </article>
  );
}

/** Why there is nothing to show yet, and what would change that. */
export function NotEnough({ trackedDays, need }: { trackedDays: number; need: number }) {
  return (
    <section class="card panel not-enough" aria-label={t('Not enough history yet')}>
      <h3 class="eyebrow">{t('Not enough history yet')}</h3>
      <p class="sub">{trackedDays === 0
        ? t('Track a few days and Tempo will start finding patterns in your own history.')
        : tn(trackedDays, 'Only {n} day has anything tracked so far. Patterns appear after about {need} days of tracking, so nothing is guessed before then.', 'Only {n} days have anything tracked so far. Patterns appear after about {need} days of tracking, so nothing is guessed before then.', { need })}</p>
    </section>
  );
}

/* ---------- about these numbers ---------- */

function noteText(n: QualityNote): string {
  switch (n.kind) {
    case 'stale': return tn(n.n, 'A timer has been running for over 12 hours. It counts up to now, so it may be inflating your totals.', '{n} timers have been running for over 12 hours. They count up to now, so they may be inflating your totals.');
    case 'open': return tn(n.n, 'A timer is still running. Its time counts up to now.', '{n} timers are still running. Their time counts up to now.');
    case 'overlap': return t('Some entries overlap, so {time} is counted twice in the totals.', { time: fmtDuration(n.ms) });
    case 'empty': return tn(n.n, '{n} day has nothing tracked. That time is unknown, not zero: totals only cover what was recorded.', '{n} days have nothing tracked. That time is unknown, not zero: totals only cover what was recorded.');
    case 'uncategorised': return t('{time} of waking time has no category, so it cannot be told apart in the breakdown.', { time: fmtDuration(n.ms) });
    case 'estimated': return t('{time} of the tracked time is a best guess (reconstructed or suggested), not recorded live.', { time: fmtDuration(n.ms) });
    default: return '';
  }
}

function noteAction(n: QualityNote): { label: string; run: () => void } | null {
  if (n.entryId && (n.kind === 'stale' || n.kind === 'open' || n.kind === 'overlap')) {
    const id = n.entryId;
    return { label: n.kind === 'overlap' ? t('Review the first one') : t('Open the timer'), run: () => ui.openEntry({ id }) };
  }
  if (n.kind === 'empty' && n.days?.length) {
    const day = n.days[0];
    return { label: t('Open the first day'), run: () => ui.set({ report: { ...ui.state.report, mode: 'day', anchor: day + 12 * HOUR } }) };
  }
  if (n.kind === 'uncategorised') return { label: t('Open log'), run: () => ui.set({ view: 'log' }) };
  return null;
}

/**
 * What the numbers do and do not cover. Shown folded: a one-line summary first, the detail on request. Tracked time is
 * only what was recorded, and nothing here guesses at what happened in the gaps.
 */
export function QualityNote({ q, awake }: { q: TrackingQuality; awake: number }) {
  const notes = qualityNotes(q, awake);
  if (!notes.length) return null;
  const urgent = notes.some((n) => n.kind === 'stale' || n.kind === 'overlap');
  return (
    <details class={`quality${urgent ? ' urgent' : ''}`}>
      <summary><Icon name="alert" size={14} /> <span>{tn(notes.length, 'About these numbers: {n} note', 'About these numbers: {n} notes')}</span></summary>
      <p class="sub small">{t('Tracked time is what was recorded, not everything you did. Where nothing was recorded, Tempo does not guess.')}</p>
      <ul>
        {notes.map((n) => {
          const a = noteAction(n);
          return (
            <li key={n.kind}>
              <span>{noteText(n)}</span>
              {a && <button type="button" class="link-btn" onClick={a.run}>{a.label}</button>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
