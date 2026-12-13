import { t } from '../i18n';
import { useState } from 'preact/hooks';
import { addProject } from '../actions';
import { sortProjects } from '../core/projects';
import { useData } from './hooks';

const NEW = '__new__';

/**
 * Pick a project, or make one without leaving the form: choosing "New project…" shows a name field, and the project
 * exists the moment you press Enter. Used wherever something can belong to a project.
 */
export function ProjectSelect({ id, value, onChange, label = t('Project') }: { id: string; value: string | null | undefined; onChange: (id: string | null) => void; label?: string }) {
  const s = useData();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const list = sortProjects(s.projects()).filter((p) => p.status !== 'done' || p.id === value);

  const create = () => {
    const p = addProject(name);
    if (p) onChange(p.id);
    setName('');
    setAdding(false);
  };

  return (
    <div class="field">
      <label for={id}>{label} <span class="opt-note">{t('optional')}</span></label>
      {adding ? (
        <div class="inline-add">
          <input
            id={id} class="ctl" type="text" maxLength={80} autocomplete="off" autoFocus placeholder={t('Project name')} value={name}
            onInput={(e) => setName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                create();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setAdding(false);
              }
            }}
          />
          <button type="button" class="btn" disabled={!name.trim()} onClick={create}>{t('Create')}</button>
          <button type="button" class="btn ghost" onClick={() => setAdding(false)}>{t('Cancel')}</button>
        </div>
      ) : (
        <select id={id} class="ctl select-ctl" value={value ?? ''} onChange={(e) => (e.currentTarget.value === NEW ? setAdding(true) : onChange(e.currentTarget.value || null))}>
          <option value="">{t('None')}</option>
          {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value={NEW}>{t('＋ New project…')}</option>
        </select>
      )}
    </div>
  );
}
