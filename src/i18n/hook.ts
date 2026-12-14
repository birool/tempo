import { useEffect, useState } from 'preact/hooks';
import { getLang, onLang, type Lang } from './index';

/** Re-render when the language changes. Used once at the top of the app, so everything below follows. */
export function useLang(): Lang {
  const [l, set] = useState<Lang>(getLang());
  useEffect(() => onLang(() => set(getLang())), []);
  return l;
}
