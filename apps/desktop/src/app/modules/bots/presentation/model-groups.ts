import type { ModelSummary } from '@fauve/shared';

export type ModelGroup = { readonly name: string; readonly models: readonly ModelSummary[] };

export function groupModels(models: readonly ModelSummary[]): ModelGroup[] {
  const groups = new Map<string, ModelSummary[]>();
  for (const model of models) {
    const slash = model.id.indexOf('/');
    const name = slash > 0 ? model.id.slice(0, slash) : '';
    const group = groups.get(name);
    if (group === undefined) {
      groups.set(name, [model]);
    } else {
      group.push(model);
    }
  }
  return [...groups].map(([name, grouped]) => ({ name, models: grouped }));
}
