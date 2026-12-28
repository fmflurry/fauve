import { groupModels } from './model-groups';

describe('groupModels', () => {
  it('groups by provider prefix in list order, and keeps unprefixed ids in one unnamed group', () => {
    expect(
      groupModels([
        { id: 'opus', label: 'Opus' },
        { id: 'opencode-go/kimi-k3', label: 'Kimi K3' },
        { id: 'opencode/gpt-5.4', label: 'GPT-5.4' },
        { id: 'opencode-go/glm-5.3', label: 'GLM 5.3' },
      ]).map((group) => [group.name, group.models.map((model) => model.id)]),
    ).toEqual([
      ['', ['opus']],
      ['opencode-go', ['opencode-go/kimi-k3', 'opencode-go/glm-5.3']],
      ['opencode', ['opencode/gpt-5.4']],
    ]);
    expect(groupModels([])).toEqual([]);
  });
});
