import { t } from '../i18n';
import { useEffect, useState } from 'preact/hooks';
import type { Category } from '../core/types';
import { ProjectForm, type ProjectDraft } from './ProjectForm';

/** The "New project" card at the top of the Projects tab: the whole form, open by default, can be hidden. */
export function ProjectCreateCard({ categories, todayKey, onCreateArea, onCreate, preset }: {
  categories: Category[];
  todayKey: string;
  onCreateArea: (name: string) => string;
  /** Saves the project. The form clears itself for the next one afterwards. */
  onCreate: (draft: ProjectDraft) => void;
  /** Fill the name (for example from an idea button). A new `n` starts the form over with that name. */
  preset?: { name: string; n: number } | null;
}) {
  const [open, setOpen] = useState(true);
  const [round, setRound] = useState(0); // changing the key gives the form a fresh start
  useEffect(() => {
    if (preset) setOpen(true);
  }, [preset?.n]);
  return (
    <section class="card panel pform-card" aria-label={t('New project')}>
      <div class="pform-head">
        <h3 class="eyebrow">{t('New project')}</h3>
        <button type="button" class="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Hide form') : t('Show form')}</button>
      </div>
      {open && (
        <ProjectForm
          key={`${round}-${preset?.n ?? 0}`} mode="new" initial={{ name: preset?.name ?? '', status: 'active', categoryId: null, notes: '' }}
          categories={categories} todayKey={todayKey} onCreateArea={onCreateArea}
          onSubmit={(draft) => { onCreate(draft); setRound((r) => r + 1); }}
        />
      )}
    </section>
  );
}
