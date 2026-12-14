import { T, t, tn } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { store } from '../app';
import { FIELD_TYPES, compatibleTypes, fieldUsage, hasErrors, linkableFields, seedFor, splitOptions, tidyField, typeInfo, uniqueKey, validateCategory, type CategoryErrors } from '../core/categories';
import { newId } from '../core/state';
import type { Category, FieldDef, FieldType, FieldValue, ID } from '../core/types';
import { useModal } from './dialog';
import { FieldInput } from './FieldInput';
import { catColor } from './helpers';
import { useData, useUi } from './hooks';
import { Icon } from './icons';
import { MOD } from './TimerCard';
import { ui } from './ui-state';

const COLOR_NAMES = [T('Teal'), T('Amber'), T('Coral'), T('Blue'), T('Pink'), T('Lime'), T('Violet'), T('Slate')];

export function CategoryManager() {
  const { catEditor } = useUi();
  if (!catEditor) return null;
  return <Manager initial={catEditor} />;
}

/* ---------- the dialog: a list of categories and one editor ---------- */

function Manager({ initial }: { initial: { id: ID | 'new'; name?: string } }) {
  const s = useData();
  const close = () => ui.set({ catEditor: null });
  const [sel, setSel] = useState<ID | 'new'>(initial.id);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<ID | 'new' | 'close' | null>(null);
  const [phoneList, setPhoneList] = useState(false);
  const [seed, setSeed] = useState(0);

  const go = (target: ID | 'new' | 'close') => {
    if (dirty) return setPending(target);
    apply(target);
  };
  const apply = (target: ID | 'new' | 'close') => {
    setPending(null);
    setDirty(false);
    if (target === 'close') close();
    else {
      setSel(target);
      setSeed((n) => n + 1);
      setPhoneList(false);
    }
  };
  const m = useModal(() => go('close'));
  const cats = [...s.categories()].sort((a, b) => a.name.localeCompare(b.name));
  const current = sel === 'new' ? null : s.category(sel);
  const counts = useMemo(() => {
    const c = new Map<ID, number>();
    for (const e of s.entries()) if (e.categoryId) c.set(e.categoryId, (c.get(e.categoryId) ?? 0) + 1);
    return c;
  }, [s.getVersion()]); // eslint-disable-line react-hooks/exhaustive-deps

  // A category archived elsewhere while it is open.
  useEffect(() => {
    if (sel !== 'new' && (!current || current.deleted)) setSel('new');
  }, [current?.id, current?.deleted]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <dialog class="sheet wide mgr" ref={m.ref} onCancel={m.onCancel} onClick={m.onClick} aria-label={t('Categories and fields')}>
      <div class={`mgr-grid${phoneList ? ' show-list' : ''}`}>
        <aside class="mgr-list" aria-label={t('Categories')}>
          <div class="mgr-list-head">
            <h2>{t('Categories')}</h2>
            <button type="button" class="mini phone-only" aria-label={t('Close')} onClick={() => go('close')}><Icon name="x" size={16} /></button>
          </div>
          <button type="button" class={`mgr-item new${sel === 'new' ? ' on' : ''}`} onClick={() => go('new')}>
            <Icon name="plus" size={15} /> {t('New category')}
          </button>
          <ul>
            {cats.map((c) => (
              <li key={c.id}>
                <button type="button" class={`mgr-item${sel === c.id ? ' on' : ''}`} aria-current={sel === c.id ? 'true' : undefined} onClick={() => go(c.id)}>
                  <span class="swatch" style={{ background: catColor(c) }} />
                  <span class="mgr-name">{c.name}</span>
                  <span class="mgr-count">{c.fields.length ? tn(c.fields.length, '{n} field', '{n} fields') : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section class="mgr-main">
          {pending && (
            <div class="notice warn" role="alert">
              <Icon name="alert" size={15} />
              <div>
                <p>{t('You have changes that are not saved.')}</p>
                <p class="row-gap">
                  <button type="button" class="btn sm" onClick={() => setPending(null)}>{t('Keep editing')}</button>
                  <button type="button" class="btn sm danger" onClick={() => apply(pending)}>{t('Discard changes')}</button>
                </p>
              </div>
            </div>
          )}
          <Editor
            key={`${sel}-${seed}`}
            cat={current ?? null}
            presetName={sel === 'new' && seed === 0 ? initial.name : undefined}
            entryCount={current ? counts.get(current.id) ?? 0 : 0}
            onDirty={setDirty}
            onSaved={(id) => {
              setDirty(false);
              setSel(id);
              setSeed((n) => n + 1);
            }}
            onClose={() => go('close')}
            onBack={() => setPhoneList(true)}
          />
        </section>
      </div>
    </dialog>
  );
}

/* ---------- editing one category ---------- */

interface Draft {
  name: string;
  color: number;
  aliases: string;
  fields: FieldDef[];
  /** What is typed in each choices box, so line breaks survive while typing. */
  opts: Record<string, string>;
}

function toDraft(cat: Category | null, presetName?: string): Draft {
  const fields = (cat?.fields ?? []).map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }));
  return {
    name: cat?.name ?? presetName ?? '',
    color: cat?.color ?? 0,
    aliases: (cat?.aliases ?? []).join(', '),
    fields,
    opts: Object.fromEntries(fields.map((f) => [f.key, (f.options ?? []).join('\n')])),
  };
}

const snapshotOf = (d: Draft): string =>
  JSON.stringify([d.name.trim(), d.color, d.aliases.trim(), d.fields.map((f) => ({ ...tidyField(f), options: splitOptions(d.opts[f.key] ?? '') }))]);

function Editor({ cat, presetName, entryCount, onDirty, onSaved, onClose, onBack }: {
  cat: Category | null; presetName?: string; entryCount: number;
  onDirty: (d: boolean) => void; onSaved: (id: ID) => void; onClose: () => void; onBack: () => void;
}) {
  const s = useData();
  const [d, setD] = useState<Draft>(() => toDraft(cat, presetName));
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const [errors, setErrors] = useState<CategoryErrors | null>(null);
  const [confirmHide, setConfirmHide] = useState(false);
  const initial = useRef(snapshotOf(d));
  const nameRef = useRef<HTMLInputElement>(null);
  const savedKeys = useMemo(() => new Set((cat?.fields ?? []).map((f) => f.key)), [cat?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = snapshotOf(d) !== initial.current;
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!cat) {
      const tsk = window.setTimeout(() => nameRef.current?.focus(), 40);
      return () => window.clearTimeout(tsk);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const others = s.categories().filter((c) => c.id !== cat?.id);
  const links = linkableFields(s.categories(), cat?.id ?? null);
  const fieldsWithOpts = (): FieldDef[] => d.fields.map((f) => ({ ...f, options: splitOptions(d.opts[f.key] ?? '') }));
  const patch = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const setField = (key: string, p: Partial<FieldDef>) => patch({ fields: d.fields.map((f) => (f.key === key ? { ...f, ...p } : f)) });
  const toggle = (key: string, force?: boolean) => setOpen((o) => {
    const n = new Set(o);
    if (force ?? !n.has(key)) n.add(key);
    else n.delete(key);
    return n;
  });
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= d.fields.length) return;
    const list = [...d.fields];
    [list[i], list[j]] = [list[j], list[i]];
    patch({ fields: list });
  };
  const addField = (type: FieldType) => {
    const key = uniqueKey(typeInfo(type).label, d.fields.map((f) => f.key));
    patch({ fields: [...d.fields, { key, label: '', type, ...(type === 'rating' ? {} : {}) }], opts: { ...d.opts, [key]: '' } });
    setOpen(new Set([key]));
    setAdding(false);
    window.setTimeout(() => document.getElementById(`fd-label-${key}`)?.focus(), 30);
  };
  const removeField = (key: string) => {
    patch({ fields: d.fields.filter((f) => f.key !== key) });
    toggle(key, false);
  };
  const copyFrom = (id: string) => {
    const from = s.category(id);
    if (!from) return;
    const fields = from.fields.map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }));
    patch({ fields, color: from.color, opts: Object.fromEntries(fields.map((f) => [f.key, (f.options ?? []).join('\n')])) });
  };
  const resetToDefaults = () => {
    const seedCat = cat ? seedFor(cat.id) : undefined;
    if (seedCat) setD({ ...toDraft(seedCat), name: d.name });
  };

  const save = () => {
    const fields = fieldsWithOpts();
    const errs = validateCategory({ name: d.name, fields }, others);
    setErrors(errs);
    if (hasErrors(errs)) {
      setOpen((o) => new Set([...o, ...Object.keys(errs.fields)]));
      if (errs.name) nameRef.current?.focus();
      return;
    }
    // New fields get their storage key from the label they ended up with; saved fields keep theirs forever.
    const taken = new Set(fields.filter((f) => savedKeys.has(f.key)).map((f) => f.key));
    const finalFields = fields.map((f) => {
      if (savedKeys.has(f.key)) return f;
      const key = uniqueKey(f.label, taken);
      taken.add(key);
      return { ...f, key };
    });
    const aliases = d.aliases.split(',').map((a) => a.trim().toLowerCase()).filter(Boolean).slice(0, 12);
    const now = Date.now();
    const saved = store.saveCategory({
      id: cat?.id ?? 'cat-' + newId(), name: d.name.trim().replace(/\s+/g, ' ').slice(0, 40), color: d.color, aliases,
      fields: finalFields.map(tidyField), createdAt: cat?.createdAt ?? now, updatedAt: now,
    }, now);
    initial.current = snapshotOf(d);
    ui.toast(cat ? t('Saved {name}', { name: saved.name }) : t('Created {name}. It is ready to use.', { name: saved.name }));
    onSaved(saved.id);
  };

  const hide = () => {
    if (!cat) return;
    const prev = store.archiveCategory(cat.id, Date.now());
    ui.toast(t('Hid {name}', { name: cat.name }), prev ? { label: t('Undo'), run: () => store.saveCategory({ ...prev, deleted: false }, Date.now()) } : undefined);
    onClose();
  };

  const [previewData, setPreviewData] = useState<Record<string, FieldValue>>({});
  const previewFields = fieldsWithOpts().filter((f) => f.label.trim());
  const isSeed = !!(cat && seedFor(cat.id));

  return (
    <form class="mgr-form" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }} noValidate>
      <header class="mgr-head">
        <button type="button" class="mini phone-only" aria-label={t('Back to categories')} onClick={onBack}><Icon name="back" size={18} /></button>
        <h2>{cat ? t('Edit {name}', { name: cat.name }) : t('New category')}</h2>
        <button type="button" class="mini" aria-label={t('Close')} onClick={onClose}><Icon name="x" size={18} /></button>
      </header>

      <div class="mgr-scroll">
        <div class="field">
          <label for="cat-name">{t('Name')}</label>
          <input id="cat-name" ref={nameRef} class="ctl" type="text" maxLength={40} autocomplete="off" value={d.name} placeholder={t('Podcast, Side project, Garden…')} onInput={(e) => patch({ name: e.currentTarget.value })} aria-invalid={!!errors?.name} />
          {errors?.name && <p class="err" role="alert">{errors.name}</p>}
        </div>

        <div class="field">
          <span class="flabel" id="cat-color-l">{t('Colour')}</span>
          <div class="swatches" role="radiogroup" aria-labelledby="cat-color-l">
            {COLOR_NAMES.map((n, i) => (
              <button key={n} type="button" role="radio" aria-checked={d.color === i} aria-label={t(n)} class={`sw${d.color === i ? ' on' : ''}`} style={{ background: `var(--k${i})` }} onClick={() => patch({ color: i })}>
                {d.color === i && <Icon name="check" size={14} />}
              </button>
            ))}
          </div>
        </div>

        <div class="field">
          <label for="cat-alias">{t('Also called')}</label>
          <input id="cat-alias" class="ctl" type="text" autocomplete="off" value={d.aliases} placeholder={t('pod, listening')} onInput={(e) => patch({ aliases: e.currentTarget.value })} />
          <p class="hint">{t('Words that mean this category when you capture something quickly, separated by commas.')}</p>
        </div>

        {!cat && s.categories().some((c) => c.fields.length > 0) && d.fields.length === 0 && (
          <div class="field">
            <label for="cat-copy">{t('Start from')}</label>
            <select id="cat-copy" class="ctl select-ctl" onChange={(e) => { if (e.currentTarget.value) copyFrom(e.currentTarget.value); e.currentTarget.value = ''; }}>
              <option value="">{t('An empty category')}</option>
              {s.categories().filter((c) => c.fields.length).sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{t('Copy the fields of {name}', { name: c.name })}</option>)}
            </select>
          </div>
        )}

        <section class="mgr-fields" aria-label={t('Fields')}>
          <div class="mgr-fields-head">
            <div>
              <h3>{t('Fields')}</h3>
              <p class="hint">{t('What this category asks for when you track it. Mark the few that matter most to show them on the running card.')}</p>
            </div>
          </div>

          {d.fields.length === 0 && <p class="empty-note">{t('No fields yet. A category works fine without any; add them when you want details like a project, pages or a rating.')}</p>}

          <ol class="fdefs">
            {d.fields.map((f, i) => {
              const info = typeInfo(f.type);
              const isOpen = open.has(f.key);
              const err = errors?.fields[f.key];
              const usage = cat ? fieldUsage(s.entries(), cat.id, f.key) : 0;
              const types = savedKeys.has(f.key) ? compatibleTypes(f.type) : FIELD_TYPES;
              const sourced = info.options || f.type === 'text' || f.type === 'people';
              return (
                <li key={f.key} class={`fdef${isOpen ? ' open' : ''}${err ? ' bad' : ''}`}>
                  <div class="fdef-head">
                    <button type="button" class="fdef-title" aria-expanded={isOpen} aria-controls={`fd-body-${f.key}`} onClick={() => toggle(f.key)}>
                      <Icon name="down" size={15} class="chev" />
                      <span class="fdef-label">{f.label.trim() || t('Untitled field')}</span>
                      <span class="fdef-type">{t(info.label)}</span>
                      {f.quick && <span class="badge">{t('On running card')}</span>}
                    </button>
                    <button type="button" class="mini" aria-label={t('Move {v} up', { v: f.label || t('field') })} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={15} /></button>
                    <button type="button" class="mini" aria-label={t('Move {v} down', { v: f.label || t('field') })} disabled={i === d.fields.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={15} /></button>
                    <button type="button" class="mini del" aria-label={t('Remove {v}', { v: f.label || t('field') })} onClick={() => removeField(f.key)}><Icon name="trash" size={15} /></button>
                  </div>
                  {err && <p class="err" role="alert">{err}</p>}
                  {isOpen && (
                    <div class="fdef-body" id={`fd-body-${f.key}`}>
                      <div class="grid2">
                        <div class="field">
                          <label for={`fd-label-${f.key}`}>{t('Label')}</label>
                          <input id={`fd-label-${f.key}`} class="ctl" type="text" maxLength={40} autocomplete="off" value={f.label} placeholder={t('What is it called?')} onInput={(e) => setField(f.key, { label: e.currentTarget.value })} />
                        </div>
                        <div class="field">
                          <label for={`fd-type-${f.key}`}>{t('Type')}</label>
                          <select id={`fd-type-${f.key}`} class="ctl select-ctl" value={f.type} onChange={(e) => setField(f.key, { type: e.currentTarget.value as FieldType })} disabled={types.length < 2}>
                            {types.map((tsk) => <option key={tsk.type} value={tsk.type}>{t(tsk.label)}</option>)}
                          </select>
                        </div>
                      </div>
                      {savedKeys.has(f.key) && types.length < FIELD_TYPES.length && <p class="hint">{t('The type can only change to a similar one, so what you entered earlier stays readable.')}</p>}

                      {info.options && (
                        <div class="field">
                          <label for={`fd-opts-${f.key}`}>{t('Choices')}</label>
                          <textarea id={`fd-opts-${f.key}`} class="ctl" rows={4} value={d.opts[f.key] ?? ''} placeholder={t('One per line\nLow\nNormal\nHigh')} onInput={(e) => patch({ opts: { ...d.opts, [f.key]: e.currentTarget.value } })} />
                        </div>
                      )}

                      {sourced && (
                        <div class="field">
                          <label for={`fd-src-${f.key}`}>{info.options ? t('More choices come from') : t('Suggestions come from')}</label>
                          <select id={`fd-src-${f.key}`} class="ctl select-ctl" value={f.source === 'field' ? 'field' : f.source === 'history' || !info.options ? 'history' : 'list'} onChange={(e) => setField(f.key, { source: e.currentTarget.value as FieldDef['source'], sourceRef: e.currentTarget.value === 'field' ? f.sourceRef ?? links[0]?.ref : undefined })}>
                            {info.options && <option value="list">{t('Only the choices above')}</option>}
                            <option value="history">{info.options ? t('What I have entered here before') : t('What I have entered here before (default)')}</option>
                            {links.length > 0 && <option value="field">{t('Another field’s values')}</option>}
                          </select>
                          {f.source === 'field' && (
                            <select class="ctl select-ctl" aria-label={t('Field to take values from')} value={f.sourceRef ?? ''} onChange={(e) => setField(f.key, { sourceRef: e.currentTarget.value })}>
                              {links.map((l) => <option key={l.ref} value={l.ref}>{l.label}</option>)}
                            </select>
                          )}
                          <p class="hint">
                            {f.source === 'field' ? t('Whatever you have entered in that field shows up here too. Handy for a project that appears in several categories.') : info.options && (f.source ?? 'list') === 'list' ? t('Fixed list. Nothing else can be picked.') : t('Newly typed values are remembered and offered next time.')}
                          </p>
                        </div>
                      )}

                      {info.unit && (
                        <div class="field narrow">
                          <label for={`fd-unit-${f.key}`}>{t('Unit')} <span class="opt-note">{t('optional')}</span></label>
                          <input id={`fd-unit-${f.key}`} class="ctl" type="text" maxLength={8} autocomplete="off" value={f.unit ?? ''} placeholder={t('km, p., %')} onInput={(e) => setField(f.key, { unit: e.currentTarget.value })} />
                        </div>
                      )}

                      {(f.type === 'text' || f.type === 'longtext' || f.type === 'people' || f.type === 'number') && (
                        <div class="field">
                          <label for={`fd-ph-${f.key}`}>{t('Placeholder')} <span class="opt-note">{t('optional')}</span></label>
                          <input id={`fd-ph-${f.key}`} class="ctl" type="text" maxLength={80} autocomplete="off" value={f.placeholder ?? ''} onInput={(e) => setField(f.key, { placeholder: e.currentTarget.value })} />
                        </div>
                      )}

                      <div class="field">
                        <label for={`fd-help-${f.key}`}>{t('Help text')} <span class="opt-note">{t('optional')}</span></label>
                        <input id={`fd-help-${f.key}`} class="ctl" type="text" maxLength={140} autocomplete="off" value={f.help ?? ''} placeholder={t('A hint shown while filling it in')} onInput={(e) => setField(f.key, { help: e.currentTarget.value })} />
                      </div>

                      <div class="switches">
                        <label class="check-inline"><input type="checkbox" checked={!!f.quick} onChange={(e) => setField(f.key, { quick: e.currentTarget.checked })} /> {t('Show on the running card')}</label>
                        <label class="check-inline"><input type="checkbox" checked={!!f.remember} onChange={(e) => setField(f.key, { remember: e.currentTarget.checked })} /> {t('Start each session with the last value')}</label>
                      </div>
                      {usage > 0 && <p class="hint">{tn(usage, '{n} entry has a value here. Removing the field hides it but does not delete it.', '{n} entries have a value here. Removing the field hides it but does not delete it.')}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          {adding ? (
            <div class="type-grid" role="group" aria-label={t('Choose a field type')}>
              {FIELD_TYPES.map((tsk) => (
                <button key={tsk.type} type="button" class="type-tile" onClick={() => addField(tsk.type)}>
                  <strong>{t(tsk.label)}</strong>
                  <span>{t(tsk.hint)}</span>
                </button>
              ))}
              <button type="button" class="btn ghost sm" onClick={() => setAdding(false)}>{t('Cancel')}</button>
            </div>
          ) : (
            <button type="button" class="btn add-field" onClick={() => setAdding(true)}><Icon name="plus" size={15} /> {t('Add a field')}</button>
          )}
        </section>

        {previewFields.length > 0 && (
          <section class="mgr-preview" aria-label={t('Preview')}>
            <h3>{t('Preview')}</h3>
            <p class="hint">{t('How it looks when you fill it in. Nothing here is saved.')}</p>
            {previewFields.map((f) => (
              <div class="field" key={`${f.key}-${f.type}-${JSON.stringify(f.options)}-${f.source}-${f.sourceRef}`}>
                <label for={`pv-${f.key}`}>{f.label}</label>
                {f.help && <p class="hint">{f.help}</p>}
                <FieldInput id={`pv-${f.key}`} field={f} value={previewData[f.key]} categoryId={cat?.id ?? null} live onChange={(v) => setPreviewData((p) => ({ ...p, [f.key]: v }))} />
              </div>
            ))}
          </section>
        )}

        {cat && (
          <section class="mgr-danger" aria-label={t('More')}>
            {isSeed && <button type="button" class="btn ghost sm" onClick={resetToDefaults}><Icon name="repeat" size={14} /> {t('Reset fields to the defaults')}</button>}
            {!confirmHide ? (
              <button type="button" class="btn danger sm" onClick={() => setConfirmHide(true)}><Icon name="trash" size={14} /> {t('Hide this category')}</button>
            ) : (
              <div class="notice warn">
                <Icon name="alert" size={15} />
                <div>
                  <p>{(entryCount ? tn(entryCount, 'Hide {name}? It leaves every list, and your {n} entry keeps it. Typing the name again brings it back.', 'Hide {name}? It leaves every list, and your {n} entries keep it. Typing the name again brings it back.', { name: cat.name }) : t('Hide {name}? It leaves every list. Typing the name again brings it back.', { name: cat.name }))}</p>
                  <p class="row-gap">
                    <button type="button" class="btn sm" onClick={() => setConfirmHide(false)}>{t('Cancel')}</button>
                    <button type="button" class="btn sm danger" onClick={hide}>{t('Hide')}</button>
                  </p>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <footer class="dlg-foot">
        <span class="spacer" />
        <button type="button" class="btn ghost" onClick={onClose}>{dirty ? t('Cancel') : t('Close')}</button>
        <button type="submit" class="btn primary" disabled={!dirty && !!cat}>{cat ? t('Save changes') : t('Create category')} <kbd class="on-accent">{MOD} ↵</kbd></button>
      </footer>
    </form>
  );
}
