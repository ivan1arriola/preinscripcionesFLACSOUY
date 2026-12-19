const KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'fbclid'] as const;
const STORE_KEY = 'flacso:utm';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Primera página del portal que vio la persona y, si venía de otro sitio, de dónde: solo origen y ruta. */
export interface Entry { landing?: string; referrer?: string }
interface Captured { utm: Record<string, string>; entry: Entry }

function currentEntry(): Entry {
  const entry: Entry = { landing: `${window.location.origin}${window.location.pathname}` };
  try {
    const from = new URL(document.referrer);
    if (from.origin !== window.location.origin) entry.referrer = `${from.origin}${from.pathname}`;
  } catch {
    // sin referente (acceso directo) o inválido
  }
  return entry;
}

function readStored(): { utm?: Record<string, string>; entry?: Entry } | null {
  const stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
  return stored && typeof stored.exp === 'number' && stored.exp > Date.now() ? stored : null;
}

/**
 * Una URL con UTM reemplaza lo guardado (30 días en localStorage); sin UTM se conserva la última fuente vigente.
 * La página de entrada y el referente se guardan con ella y no cambian mientras la fuente sea la misma.
 */
function capture(): Captured {
  try {
    const params = new URLSearchParams(window.location.search);
    const found: Record<string, string> = {};
    for (const key of KEYS) {
      const value = params.get(key)?.trim().slice(0, key === 'fbclid' ? 500 : 200);
      if (value) found[key] = value;
    }
    const stored = readStored();
    if (Object.keys(found).length > 0) {
      const entry = stored && JSON.stringify(stored.utm) === JSON.stringify(found) && stored.entry ? stored.entry : currentEntry();
      localStorage.setItem(STORE_KEY, JSON.stringify({ utm: found, entry, exp: Date.now() + TTL_MS }));
      return { utm: found, entry };
    }
    if (stored) return { utm: stored.utm ?? {}, entry: stored.entry ?? {} };
    const entry = currentEntry();
    localStorage.setItem(STORE_KEY, JSON.stringify({ utm: {}, entry, exp: Date.now() + TTL_MS }));
    return { utm: {}, entry };
  } catch {
    return { utm: {}, entry: {} }; // storage bloqueado: se pierde el UTM, nunca se rompe el envío
  }
}

// Se evalúa al cargar la app, antes de que el router cambie la URL.
const landed = capture();

export const getUtm = (): Record<string, string> => ({ ...landed.utm, ...capture().utm });
export const getEntry = (): Entry => ({ ...landed.entry, ...capture().entry });
