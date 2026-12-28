import { describe, expect, it } from 'vitest';
import { pluginActionValue, userPluginManifest, validPluginValues } from '@fauve/shared';
import { pluginExamples, pluginSlug } from './plugin-examples';

describe('guided plugin examples', () => {
  it.each(pluginExamples)(
    'can install and try $title without changing its sample',
    ({ manifest, values }) => {
      const parsed = userPluginManifest.parse(manifest);
      expect(validPluginValues(parsed, values)).toBe(true);
      for (const action of parsed.actions) {
        const old = values[action.field];
        const next = pluginActionValue(action, old);
        expect(next).not.toEqual(old);
        expect(validPluginValues(parsed, { ...values, [action.field]: next })).toBe(true);
      }
    },
  );
  it('creates valid identifiers for accented, short, numeric and reserved names', () => {
    for (const name of ['Mes étagères', 'X', '2027', '記録', 'Shopping List', 'catalog']) {
      expect(
        userPluginManifest.safeParse({ ...pluginExamples[0]?.manifest, name, id: pluginSlug(name) })
          .success,
      ).toBe(true);
    }
  });
});
