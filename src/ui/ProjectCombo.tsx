import { t } from '../i18n';
import { useEffect, useState } from 'preact/hooks';
import { ComboInput, type Item } from './ComboInput';
import { addProject } from '../actions';
import { store } from '../app';
import { sortProjects } from '../core/projects';
import { catColor } from './helpers';
import { useData } from './hooks';
import { Icon } from './icons';

export interface ProjectOption {
  id: string;
  name: string;
  status: 'active' | 'paused' | 'done';
  /** CSS colour of the project's first area. */
  color?: string;
}

/**
 * Pick a project by typing: matching projects are listed, and a new name offers "Create …". The x clears it.
 * It holds no data of its own: the caller passes the projects and a function that creates one.
 */
export function ProjectComboView({ id, value, projects, onChange, onCreate, label = t('Project') }: {
  id: string;
  value: string | null;
  projects: ProjectOption[];
  onChange: (id: string | null) => void;
  /** Finds or creates a project by name. */
  onCreate: (name: string) => { id: string; name: string };
  label?: string;
}) {
  const byId = (pid: string | null) => projects.find((p) => p.id === pid);
  const [text, setText] = useState(byId(value)?.name ?? '');
  // Follow a selection made elsewhere. A cleared value is not pushed back, so it never overwrites typing.
  useEffect(() => {
    const p = byId(value);
    if (p) setText(p.name);
  }, [value]);

  const exact = (q: string) => projects.find((p) => p.name.toLowerCase() === q.trim().toLowerCase());
  const commit = (p: { id: string; name: string } | null) => {
    onChange(p?.id ?? null);
    setText(p?.name ?? '');
  };
  const submit = (q: string) => {
    const name = q.trim();
    commit(name ? exact(name) ?? onCreate(name) : null);
  };

  const getItems = (q: string, typed: boolean): Item[] => {
    const needle = typed ? q.trim().toLowerCase() : '';
    const items: Item[] = projects
      .filter((p) => p.status !== 'done' || p.id === value)
      .filter((p) => !needle || p.name.toLowerCase().includes(needle))
      .slice(0, 8)
      .map((p) => ({ value: p.id, label: p.name, color: p.color, hint: p.status === 'paused' ? t('Paused') : undefined }));
    const name = q.trim();
    if (typed && name && !exact(name)) items.push({ value: name, label: t('Create “{name}”', { name }), create: true });
    return items;
  };

  return (
    <div class="field">
      <label for={id}>{label} <span class="opt-note">{t('optional')}</span></label>
      <ComboInput
        id={id} value={text} ariaLabel={label} placeholder={t('Find or create a project')} wrapperClass="combo combo-field" ctlClass="ctl"
        before={<span class="combo-ico" aria-hidden="true"><Icon name="folder" size={15} /></span>}
        getItems={getItems}
        onChange={setText}
        onPick={(item) => (item.create ? submit(item.value) : commit(byId(item.value) ?? null))}
        onSubmit={submit}
        onBlurCommit={(q) => {
          if (!q.trim()) onChange(null); // emptied by hand
          else commit(exact(q) ?? byId(value) ?? null); // unmatched text goes back to the selection
        }}
        onClear={() => commit(null)}
        clearLabel="Clear project"
      />
    </div>
  );
}

/** The project picker used by the task editor and the entry editor: pick, type to find, or type a new name. */
export function ProjectCombo({ id, value, onChange, label }: { id: string; value: string | null | undefined; onChange: (id: string | null) => void; label?: string }) {
  const s = useData();
  const projects: ProjectOption[] = sortProjects(s.projects()).map((p) => ({ id: p.id, name: p.name, status: p.status, color: catColor(store.areasOf(p)[0]) }));
  return (
    <ProjectComboView
      id={id} value={value ?? null} projects={projects} label={label} onChange={onChange}
      onCreate={(name) => {
        const p = addProject(name);
        return p ? { id: p.id, name: p.name } : { id: '', name: '' };
      }}
    />
  );
}
