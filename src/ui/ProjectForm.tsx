import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { formatBudget, parseBudget, shiftDay, type ProjectExtras } from '../core/project-extras';
import type { Category } from '../core/types';
import { AreaPicker, LinksField, PriorityField, StartDateField, StepsField, TagsField } from './ProjectFields';
import { Icon } from './icons';

export interface ProjectDraft extends ProjectExtras {
  id?: string;
  name: string;
  status: 'active' | 'paused' | 'done';
  categoryId: string | null;
  notes: string;
  due?: string;
  /** Minutes. */
  budget?: number;
}

const BUDGET_HOURS = [5, 10, 20, 40];

/**
 * The whole project form: every field, grouped, on the page itself (no dialog). Used for creating on the Projects
 * tab and for editing in the project's own page. It holds no store logic; the caller saves with `onSubmit`.
 */
export function ProjectForm({ initial, mode, categories, todayKey, onCreateArea, onSubmit, onCancel, onDelete, narrow }: {
  initial: ProjectDraft;
  mode: 'new' | 'edit';
  categories: Category[];
  todayKey: string;
  onCreateArea: (name: string) => string;
  onSubmit: (draft: ProjectDraft) => void;
  onCancel?: () => void;
  onDelete?: () => void;
  /** One column, for use inside a dialog. */
  narrow?: boolean;
}) {
  const [d, setD] = useState<ProjectDraft>(initial);
  const [budgetText, setBudgetText] = useState(initial.budget ? formatBudget(initial.budget) : '');
  const [error, setError] = useState('');
  const patch = (p: Partial<ProjectDraft>) => setD((x) => ({ ...x, ...p }));

  const setBudget = (text: string) => {
    setBudgetText(text);
    const m = parseBudget(text);
    patch({ budget: m && m > 0 ? m : undefined });
  };

  const submit = () => {
    if (!d.name.trim()) return setError(t('Give the project a name.'));
    if (budgetText.trim() && parseBudget(budgetText) === null) return setError(t('Time budget looks like 20h or 12h 30m.'));
    setError('');
    onSubmit(d);
  };

  const quickDue: [string, number][] = [[t('In a week'), 7], [t('In two weeks'), 14], [t('In a month'), 30]];

  return (
    <form class={`pform${narrow ? ' narrow' : ''}`} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); submit(); } }}>
      <div class="pform-col">
        <div class="field">
          <label for="pf-name">{t('Name')}</label>
          <input id="pf-name" class="ctl" type="text" maxLength={80} autocomplete="off" value={d.name} placeholder={t('What are you working toward?')} onInput={(e) => patch({ name: e.currentTarget.value })} />
        </div>
        <div class="field">
          <label>{t('Areas')} <span class="opt-note">{t('pick one or more. The first you pick sets the colour')}</span></label>
          <AreaPicker categories={categories} value={d.categoryIds ?? (d.categoryId ? [d.categoryId] : [])} onChange={(categoryIds) => patch({ categoryIds })} onCreate={onCreateArea} />
        </div>
        <div class="field">
          <label for="pf-outcome">{t('Outcome')} <span class="opt-note">{t('what “done” looks like')}</span></label>
          <textarea id="pf-outcome" class="ctl" rows={2} maxLength={400} value={d.outcome ?? ''} placeholder={t('One or two sentences')} onInput={(e) => patch({ outcome: e.currentTarget.value })} />
        </div>
        <StepsField label={t('Milestones')} items={d.milestones ?? []} placeholder={t('Add a milestone and press Enter')} onChange={(milestones) => patch({ milestones })} />
        <div class="field">
          <label for="pf-notes">{t('Notes')} <span class="opt-note">{t('why it matters')}</span></label>
          <textarea id="pf-notes" class="ctl" rows={3} maxLength={4000} value={d.notes} placeholder={t('A sentence or two is plenty')} onInput={(e) => patch({ notes: e.currentTarget.value })} />
        </div>
      </div>

      <div class="pform-col">
        <div class="field">
          <label id="pf-status-l">{t('Status')}</label>
          <div class="seg" role="group" aria-labelledby="pf-status-l">
            {(['active', 'paused', 'done'] as const).map((s) => (
              <button key={s} type="button" class="seg-btn" aria-pressed={d.status === s} onClick={() => patch({ status: s })}>{s === 'active' ? t('Active') : s === 'paused' ? t('Paused') : t('Done')}</button>
            ))}
          </div>
        </div>
        <PriorityField value={d.priority} onChange={(priority) => patch({ priority })} />
        <StartDateField value={d.startDate} due={d.due} onChange={(startDate) => patch({ startDate })} />
        <div class="field">
          <label id="pf-due-l">{t('Due')} <span class="opt-note">{t('optional')}</span></label>
          <div class="seg" role="group" aria-labelledby="pf-due-l">
            {quickDue.map(([label, n]) => {
              const key = shiftDay(todayKey, n);
              return <button key={label} type="button" class="seg-btn" aria-pressed={d.due === key} onClick={() => patch({ due: d.due === key ? undefined : key })}>{label}</button>;
            })}
            <input class="ctl date-ctl" type="date" aria-label={t('Pick a due date')} min={todayKey} value={d.due ?? ''} onInput={(e) => patch({ due: e.currentTarget.value || undefined })} />
            {d.due && <button type="button" class="btn ghost" aria-label={t('Clear due date')} onClick={() => patch({ due: undefined })}>{t('Clear')}</button>}
          </div>
        </div>
        <div class="field">
          <label id="pf-budget-l">{t('Time budget')} <span class="opt-note">{t('optional. How much time it deserves')}</span></label>
          <div class="seg" role="group" aria-labelledby="pf-budget-l">
            {BUDGET_HOURS.map((h) => (
              <button key={h} type="button" class="seg-btn" aria-pressed={d.budget === h * 60} onClick={() => setBudget(d.budget === h * 60 ? '' : `${h}h`)}>{h}h</button>
            ))}
            <input class="ctl est-ctl" type="text" autocomplete="off" aria-label={t('Time budget')} placeholder={t('Other, e.g. 12h')} value={budgetText} onInput={(e) => setBudget(e.currentTarget.value)} />
          </div>
        </div>
        <TagsField value={d.tags ?? []} onChange={(tags) => patch({ tags })} />
        <LinksField value={d.links ?? []} onChange={(links) => patch({ links })} />
      </div>

      {error && <p class="err pform-wide" role="alert">{error}</p>}
      <div class="pform-foot pform-wide">
        {onDelete && <button type="button" class="btn danger" onClick={onDelete}><Icon name="trash" size={15} /> {t('Delete')}</button>}
        <span class="spacer" />
        {onCancel && <button type="button" class="btn ghost" onClick={onCancel}>{t('Cancel')}</button>}
        <button type="submit" class="btn primary">{mode === 'edit' ? t('Save project') : t('Create project')}</button>
      </div>
    </form>
  );
}
