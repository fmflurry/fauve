import type { ModelList } from '@fauve/shared';
import { displayName, modelSections, runningModelLabel } from './model-sections';

const opencode = [
  { id: 'opencode/big-pickle', label: 'Default / OpenCode/Big Pickle' },
  { id: 'opencode/beam-free', label: 'Default / OpenCode/Beam Free' },
  { id: 'opencode-go/kimi-k3', label: 'OpenCode Go/Kimi K3' },
  { id: 'opencode-go/beam-free', label: 'OpenCode Go/Beam Free' },
  { id: 'anthropic/claude-opus-5-5', label: 'Anthropic/Claude Opus 5.5' },
  { id: 'opencode-go/glm-5.3', label: 'OpenCode Go/GLM 5.3' },
];

describe('model sections', () => {
  it('puts OpenCode Go first, then free, pay per use, and API-key models', () => {
    expect(
      modelSections('opencode', opencode).map((section) => [
        section.name,
        section.models.map((model) => model.id),
      ]),
    ).toEqual([
      ['OpenCode Go', ['opencode-go/kimi-k3', 'opencode-go/glm-5.3']],
      ['Free', ['opencode/beam-free', 'opencode-go/beam-free']],
      ['Pay per use', ['opencode/big-pickle']],
      ['Your API keys', ['anthropic/claude-opus-5-5']],
    ]);
  });

  it("keeps another provider's list as one unnamed section, and none when empty", () => {
    const claude = [{ id: 'opus', label: 'Opus 5.5' }];
    expect(modelSections('claude', claude)).toEqual([{ name: '', models: claude }]);
    expect(modelSections('claude', [])).toEqual([]);
  });

  it('shows the model name without its provider or option group', () => {
    expect(opencode.map(displayName)).toEqual([
      'Big Pickle',
      'Beam Free',
      'Kimi K3',
      'Beam Free',
      'Claude Opus 5.5',
      'GLM 5.3',
    ]);
    expect(displayName({ id: 'opus', label: 'Opus 5.5' })).toBe('Opus 5.5');
    expect(displayName({ id: 'x/y', label: 'Provider/' })).toBe('x/y');
  });
});

describe('runningModelLabel', () => {
  const list: ModelList = {
    provider: 'opencode',
    defaultId: 'opencode/default-1',
    models: [
      { id: 'opus-4', label: 'Anthropic/Opus 4' },
      { id: 'opencode/default-1', label: 'Default / Kimi K3' },
    ],
    efforts: [],
    defaultEffort: null,
  };

  it('names the saved model by its short name, else the default, else the id or the label', () => {
    expect(runningModelLabel(list, 'opus-4', 'Server')).toBe('Opus 4');
    expect(runningModelLabel(list, null, 'Server')).toBe('Kimi K3');
    expect(runningModelLabel(list, 'gone-1', 'Server')).toBe('gone-1');
    expect(runningModelLabel(null, null, 'Server')).toBe('Server');
  });
});
