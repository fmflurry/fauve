import { translate } from '@/core/i18n';
import type { ModelList, ModelSummary } from '@fauve/shared';

export type ModelSection = { readonly name: string; readonly models: readonly ModelSummary[] };

export function displayName(model: ModelSummary): string {
  const slash = model.label.lastIndexOf('/');
  return (slash >= 0 ? model.label.slice(slash + 1) : model.label).trim() || model.id;
}

export function runningModelLabel(
  list: ModelList | null,
  saved: string | null,
  fallback: string,
): string {
  const id = saved ?? list?.defaultId ?? null;
  const model = list?.models.find((entry) => entry.id === id);
  return model === undefined ? (id ?? fallback) : displayName(model);
}

export function modelSource(model: ModelSummary): string {
  const slash = model.id.indexOf('/');
  return slash > 0 ? model.id.slice(0, slash) : '';
}

export function modelSections(provider: string, models: readonly ModelSummary[]): ModelSection[] {
  if (provider !== 'opencode') {
    return models.length === 0 ? [] : [{ name: '', models }];
  }
  const sections: { name: string; models: ModelSummary[] }[] = [
    { name: 'OpenCode Go', models: [] },
    { name: 'Free', models: [] },
    { name: translate('Pay per use'), models: [] },
    { name: translate('Your API keys'), models: [] },
  ];
  const [go, free, zen, keys] = sections as [
    (typeof sections)[0],
    (typeof sections)[0],
    (typeof sections)[0],
    (typeof sections)[0],
  ];
  for (const model of models) {
    const source = modelSource(model);
    if (/-free$/i.test(model.id)) {
      free.models.push(model);
    } else if (source === 'opencode-go') {
      go.models.push(model);
    } else if (source === 'opencode') {
      zen.models.push(model);
    } else {
      keys.models.push(model);
    }
  }
  return sections.filter((section) => section.models.length > 0);
}
