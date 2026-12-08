export const LANGUAGE_FIXED_OPTIONS = ['Inglés', 'Portugués', 'Francés'] as const;
export const LANGUAGE_OTHER_OPTION = 'Otra' as const;
export const LANGUAGE_NONE_OPTION = 'Ninguna' as const;
export const LANGUAGE_OPTIONS = [
  ...LANGUAGE_FIXED_OPTIONS,
  LANGUAGE_OTHER_OPTION,
  LANGUAGE_NONE_OPTION,
] as const;

export interface ParsedLanguages {
  selected: string[];
  hasOther: boolean;
  otherText: string;
  invalidTokens: string[];
}

const FIXED_LANGUAGE_SET = new Set<string>(LANGUAGE_FIXED_OPTIONS);
const OTRA_PREFIX_PATTERN = /^Otra(?::(.*))?$/;

/** Interpreta el valor serializado en `values.lenguas` conservando todo el texto tras "Otra:". */
export function parseLenguasValue(raw: string | undefined): ParsedLanguages {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { selected: [], hasOther: false, otherText: '', invalidTokens: [] };
  }

  const selected: string[] = [];
  const invalidTokens: string[] = [];
  let hasOther = false;
  let otherText = '';

  const parts = trimmed.split(',');
  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i]!.trim();
    if (!token) {
      invalidTokens.push('');
      continue;
    }

    const otraMatch = OTRA_PREFIX_PATTERN.exec(token);
    if (otraMatch) {
      hasOther = true;
      // Todo lo que sigue a "Otra:" pertenece al texto libre (incluso si contiene comas o nombres de lenguas).
      otherText = [otraMatch[1] ?? '', ...parts.slice(i + 1)].join(',').trim();
      break;
    }

    if (token === LANGUAGE_NONE_OPTION || FIXED_LANGUAGE_SET.has(token)) {
      if (!selected.includes(token)) selected.push(token);
      continue;
    }

    invalidTokens.push(token);
  }

  return {
    selected,
    hasOther,
    otherText,
    invalidTokens,
  };
}

/** Serializa la selección de lenguas en una única cadena para BD y planilla. */
export function serializeLenguasValue(selected: string[], otherText: string): string {
  if (selected.includes(LANGUAGE_NONE_OPTION)) {
    return LANGUAGE_NONE_OPTION;
  }

  const parts: string[] = [];
  for (const option of LANGUAGE_FIXED_OPTIONS) {
    if (selected.includes(option)) parts.push(option);
  }
  if (selected.includes(LANGUAGE_OTHER_OPTION)) {
    const trimmedOther = otherText.trim();
    parts.push(trimmedOther ? `${LANGUAGE_OTHER_OPTION}: ${trimmedOther}` : LANGUAGE_OTHER_OPTION);
  }
  return parts.join(', ');
}

export interface ChannelOption {
  value: string;
  label: string;
}

/** Claves estables para comparabilidad histórica con sus textos visibles actuales. */
export const CHANNEL_OPTIONS: readonly ChannelOption[] = [
  { value: 'Instagram', label: 'Instagram' },
  { value: 'Facebook', label: 'Facebook' },
  { value: 'Linkedin', label: 'LinkedIn' },
  { value: 'WhatsApp', label: 'WhatsApp' },
  { value: 'YouTube', label: 'YouTube' },
  { value: 'Mailing', label: 'Correo de FLACSO Uruguay' },
  { value: 'Google', label: 'Búsqueda en Google' },
  { value: 'Web', label: 'Sitio web de FLACSO Uruguay' },
  { value: 'Evento', label: 'Evento o charla' },
  { value: 'Trabajo o convenio', label: 'Mi trabajo o un convenio' },
  { value: 'Recomendacion', label: 'Recomendación de una persona' },
  { value: 'Otro', label: 'Otro' },
] as const;

export const OTHER_CHANNEL_OPTIONS: readonly ChannelOption[] = CHANNEL_OPTIONS.filter(
  (option) => option.value !== 'Otro',
);

export const VALID_CHANNEL_VALUES = new Set(CHANNEL_OPTIONS.map((option) => option.value));
export const VALID_OTHER_CHANNEL_VALUES = new Set(OTHER_CHANNEL_OPTIONS.map((option) => option.value));

export const RECOMMENDATION_DETAIL_OPTIONS = [
  'Persona egresada',
  'Docente',
  'Colega o jefatura',
  'Otra persona',
] as const;

export type ChannelDetailConfig =
  | { kind: 'text'; label: string; required: boolean }
  | { kind: 'select'; label: string; required: boolean; options: readonly string[] };

const CHANNEL_DETAIL_BY_VALUE: Record<string, ChannelDetailConfig> = {
  Otro: { kind: 'text', label: '¿Cuál?', required: true },
  Evento: { kind: 'text', label: '¿Qué evento o charla?', required: false },
  Mailing: { kind: 'text', label: '¿Qué boletín o envío recordás?', required: false },
  Recomendacion: {
    kind: 'select',
    label: '¿Quién te la recomendó?',
    required: false,
    options: RECOMMENDATION_DETAIL_OPTIONS,
  },
};

const CHANNEL_LABEL_BY_VALUE = new Map(CHANNEL_OPTIONS.map((option) => [option.value, option.label]));

export function getChannelDetailConfig(fuente: string | undefined): ChannelDetailConfig | null {
  const key = (fuente ?? '').trim();
  return key ? (CHANNEL_DETAIL_BY_VALUE[key] ?? null) : null;
}

export function getChannelLabel(value: string): string {
  const trimmed = value.trim();
  return CHANNEL_LABEL_BY_VALUE.get(trimmed) ?? trimmed;
}

export function formatChannelListLabels(raw: string): string {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map(getChannelLabel)
    .join(', ');
}
