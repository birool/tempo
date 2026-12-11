/**
 * Sandboxed frames (chat previews, some embedded viewers) refuse native form submission before any "submit" event
 * fires, so Start and every other form button silently did nothing there. Tempo never wants a native submit (it is a
 * single page), so submit buttons and Enter run the same "submit" event ourselves. Behaviour elsewhere is unchanged.
 */
function submitForm(form: HTMLFormElement, submitter: HTMLElement | null): void {
  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }
  let ev: Event;
  try {
    ev = new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter });
  } catch {
    ev = new Event('submit', { bubbles: true, cancelable: true });
  }
  form.dispatchEvent(ev);
}

document.addEventListener(
  'click',
  (e) => {
    if (e.defaultPrevented) return;
    const b = (e.target as Element | null)?.closest?.('button, input[type="submit"]') as HTMLButtonElement | HTMLInputElement | null;
    if (!b || b.disabled || (b.getAttribute('type') ?? 'submit') !== 'submit' || !b.form) return;
    e.preventDefault();
    submitForm(b.form, b);
  },
  true,
);

document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target as HTMLInputElement | null;
    if (!t || t.tagName !== 'INPUT' || !t.form || /^(button|submit|checkbox|radio|range|file|reset|image)$/.test(t.type)) return;
    // With a submit button the browser clicks it for us (handled above); without one it submits directly.
    if (t.form.querySelector('button:not([type]), button[type="submit"], input[type="submit"]')) return;
    e.preventDefault();
    submitForm(t.form, null);
  },
  true,
);
