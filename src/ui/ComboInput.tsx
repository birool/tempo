import { t } from '../i18n';
import type { ComponentChildren, Ref, TargetedKeyboardEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useData } from './hooks';
import { Icon } from './icons';
import { catColor } from './helpers';
import { tagSuggestions } from '../core/suggest';
import type { Category } from '../core/types';

/** Accessible autocomplete: an input with a listbox popup. Used for categories and tags. */

export interface Item {
  value: string;
  label: string;
  hint?: string;
  color?: string;
  create?: boolean;
}

interface ComboProps {
  id: string;
  value: string;
  wrapperClass: string;
  ctlClass?: string;
  placeholder?: string;
  ariaLabel?: string;
  before?: ComponentChildren;
  after?: (api: { toggle: () => void }) => ComponentChildren;
  getItems: (query: string, typed: boolean) => Item[];
  onChange: (text: string) => void;
  onPick: (item: Item) => void;
  /** Enter with no highlighted option. */
  onSubmit?: (text: string) => void;
  onBlurCommit?: (text: string) => void;
  onKeyDown?: (e: TargetedKeyboardEvent<HTMLInputElement>) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** Called after the clear (x) button empties the field. */
  onClear?: () => void;
  clearLabel?: string;
}

export function ComboInput(p: ComboProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [items, setItems] = useState<Item[]>([]);
  const typed = useRef(false);
  const local = useRef<HTMLInputElement>(null);
  const input = (p.inputRef as typeof local | undefined) ?? local;
  const listId = `${p.id}-list`;

  const show = (query: string, isTyped: boolean) => {
    const next = p.getItems(query, isTyped);
    setItems(next);
    setActive(-1);
    setOpen(next.length > 0);
  };
  const hide = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (i: number) => {
    const it = items[i];
    if (!it) return;
    hide();
    typed.current = false;
    p.onPick(it);
  };

  useEffect(() => {
    if (active >= 0) document.getElementById(`${p.id}-o${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, p.id]);

  const onKeyDown = (e: TargetedKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) show(p.value, typed.current);
      else setActive((a) => (a + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) show(p.value, typed.current);
      else setActive((a) => (a - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      // Ctrl/Cmd+Enter belongs to the whole page (start or stop), not to the list.
      if (e.ctrlKey || e.metaKey) return;
      if (open && active >= 0) {
        e.preventDefault();
        pick(active);
      } else if (p.onSubmit) {
        e.preventDefault();
        hide();
        p.onSubmit(p.value);
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      hide();
    }
    p.onKeyDown?.(e);
  };

  return (
    <div class={p.wrapperClass}>
      {p.before}
      <input
        ref={input}
        id={p.id}
        class={p.ctlClass}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${p.id}-o${active}` : undefined}
        aria-label={p.ariaLabel}
        autocomplete="off"
        spellcheck={false}
        placeholder={p.placeholder}
        value={p.value}
        onInput={(e) => {
          typed.current = true;
          const text = e.currentTarget.value;
          p.onChange(text);
          show(text, true);
        }}
        onFocus={() => {
          typed.current = false;
          show(p.value, false);
        }}
        onBlur={() => {
          hide();
          typed.current = false;
          p.onBlurCommit?.(p.value);
        }}
        onKeyDown={onKeyDown}
      />
      {p.value && (
        <button
          type="button" class="combo-clear" tabIndex={-1} aria-label={p.clearLabel ?? t('Clear')}
          onMouseDown={(e) => {
            e.preventDefault(); // keep focus in the field
            p.onChange('');
            p.onClear?.();
            input.current?.focus();
          }}
        >
          <Icon name="x" size={13} />
        </button>
      )}
      {p.after?.({
        toggle: () => {
          input.current?.focus();
          if (open) hide();
          else show(p.value, false);
        },
      })}
      {open && (
        <ul class="listbox" id={listId} role="listbox">
          {items.map((it, i) => (
            <li
              key={it.value + (it.create ? '+' : '')}
              id={`${p.id}-o${i}`}
              role="option"
              aria-selected={i === active}
              class={`opt${it.create ? ' create' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(i);
              }}
              onMouseMove={() => active !== i && setActive(i)}
            >
              {it.create ? <Icon name="plus" size={14} /> : it.color ? <span class="swatch" style={{ background: it.color }} /> : null}
              <span class="opt-label">{it.label}</span>
              {it.hint && <span class="opt-hint">{it.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------- category ---------- */

interface CategoryProps {
  id: string;
  value: string;
  onChange: (text: string) => void;
  /** Called with the final category name (existing, or a new one the user typed). */
  onCommit: (name: string) => void;
  placeholder?: string;
  label?: string;
  variant?: 'field' | 'pill';
}

export function CategoryCombobox({ id, value, onChange, onCommit, placeholder = t('Category'), label = t('Category'), variant = 'field' }: CategoryProps) {
  const s = useData();
  const cats = s.categories();
  const match = cats.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  const canon = (text: string) => {
    const tsk = text.trim().replace(/\s+/g, ' ');
    return cats.find((c) => c.name.toLowerCase() === tsk.toLowerCase())?.name ?? tsk;
  };

  const getItems = (query: string, typed: boolean): Item[] => {
    const q = typed ? query.trim().toLowerCase() : '';
    const last = new Map<string, number>();
    for (const e of s.entries()) if (e.categoryId) last.set(e.categoryId, Math.max(last.get(e.categoryId) ?? 0, e.start));
    const pool = cats
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.aliases.some((a) => a.toLowerCase().startsWith(q)))
      .sort((a, b) => {
        const starts = Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q));
        return q && starts ? starts : (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0) || a.name.localeCompare(b.name);
      });
    const items: Item[] = pool.slice(0, 9).map((c: Category) => ({
      value: c.name,
      label: c.name,
      color: catColor(c),
      hint: c.fields.filter((f) => f.quick).slice(0, 2).map((f) => f.label).join(' · '),
    }));
    const raw = query.trim();
    if (typed && raw && !cats.some((c) => c.name.toLowerCase() === raw.toLowerCase())) items.push({ value: raw, label: t('Create “{raw}”', { raw }), create: true });
    return items;
  };

  return (
    <ComboInput
      id={id}
      value={value}
      ariaLabel={label}
      placeholder={placeholder}
      wrapperClass={`combo combo-${variant}`}
      ctlClass={variant === 'pill' ? 'ctl pill-ctl' : 'ctl'}
      before={<span class="swatch combo-swatch" style={{ background: value.trim() ? catColor(match) : 'transparent' }} aria-hidden="true" />}
      after={({ toggle }) => (
        <button class="combo-btn" type="button" tabIndex={-1} aria-label={t('Show all categories')} onMouseDown={(e) => { e.preventDefault(); toggle(); }}>
          <Icon name="down" />
        </button>
      )}
      getItems={getItems}
      onChange={onChange}
      onPick={(it) => {
        onChange(it.value);
        onCommit(canon(it.value));
      }}
      onSubmit={(text) => {
        onChange(canon(text));
        onCommit(canon(text));
      }}
      onBlurCommit={(text) => {
        const c = canon(text);
        if (c !== text) onChange(c);
        onCommit(c);
      }}
    />
  );
}

/* ---------- tags ---------- */

export const normTag = (tsk: string): string =>
  tsk.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 24);

interface TagProps {
  id: string;
  tags: string[];
  onChange: (tags: string[]) => void;
  label?: string;
  placeholder?: string;
}

export function TagInput({ id, tags, onChange, label = t('Tags'), placeholder = t('Add a tag and press Enter') }: TagProps) {
  const s = useData();
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  const add = (raw: string) => {
    const tsk = normTag(raw);
    if (tsk && !tags.includes(tsk) && tags.length < 8) onChange([...tags, tsk]);
    setText('');
  };

  const getItems = (query: string, typed: boolean): Item[] => {
    const q = typed ? normTag(query) : '';
    const items: Item[] = tagSuggestions(s.entries())
      .filter((tsk) => !tags.includes(tsk.name) && (!q || tsk.name.includes(q)))
      .slice(0, 6)
      .map((tsk) => ({ value: tsk.name, label: `#${tsk.name}`, hint: `${tsk.count}×` }));
    if (q && !tags.includes(q) && !items.some((i) => i.value === q)) items.push({ value: q, label: t('Add “#{q}”', { q }), create: true });
    return items;
  };

  return (
    <div class="field">
      <label for={id}>{label}</label>
      <ComboInput
        id={id}
        value={text}
        inputRef={ref}
        wrapperClass="tagbox"
        placeholder={tags.length ? '' : placeholder}
        before={tags.map((tsk) => (
          <span class="chip" key={tsk}>
            #{tsk}
            <button type="button" aria-label={t('Remove tag {tsk}', { tsk })} onClick={() => onChange(tags.filter((x) => x !== tsk))}>
              <Icon name="x" size={12} />
            </button>
          </span>
        ))}
        getItems={getItems}
        onChange={(v) => {
          if (v.includes(',')) {
            const parts = v.split(',');
            const rest = parts.pop() ?? '';
            parts.forEach(add);
            setText(rest);
          } else setText(v);
        }}
        onPick={(it) => {
          add(it.value);
          ref.current?.focus();
        }}
        onSubmit={(v) => add(v)}
        onBlurCommit={(v) => v.trim() && add(v)}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1));
          else if (e.key === 'Tab' && text.trim()) add(text);
        }}
      />
    </div>
  );
}
