import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ModelList, ProviderFallbackEntry } from '@fauve/shared';
import { describe, expect, it } from 'vitest';
import { FallbackChoicesFacade } from '@/modules/bots/application/facades/fallback-choices.facade';
import { FallbackListEditor } from '@/modules/bots/presentation/fallback-list/fallback-list.component';

const opencodeModels: ModelList = {
  provider: 'opencode',
  models: [
    { id: 'opencode-go/kimi', label: 'Kimi K2' },
    { id: 'opencode-go/glm', label: 'GLM 5' },
  ],
  defaultId: 'opencode-go/kimi',
  efforts: [],
  defaultEffort: null,
};
const kimiEfforts: ModelList = {
  ...opencodeModels,
  efforts: [
    { id: 'low', label: 'Low' },
    { id: 'max', label: 'Max' },
  ],
};

function render(entries: ProviderFallbackEntry[]) {
  const wanted: string[] = [];
  const choices = {
    agents: signal([
      { id: 'opencode', label: 'OpenCode', installed: true, installHint: null },
      { id: 'codex', label: 'Codex', installed: true, installHint: null },
    ]),
    serverList: signal(null),
    list: (agent: string, model: string | null) =>
      agent !== 'opencode' ? null : model === 'opencode-go/kimi' ? kimiEfforts : opencodeModels,
    want: (agent: string, model: string | null) => wanted.push(`${agent} ${model ?? '-'}`),
    load: () => undefined,
  };
  TestBed.configureTestingModule({
    imports: [FallbackListEditor],
    providers: [{ provide: FallbackChoicesFacade, useValue: choices }],
  });
  const fixture = TestBed.createComponent(FallbackListEditor);
  fixture.componentRef.setInput('entries', entries);
  const emitted: ProviderFallbackEntry[][] = [];
  fixture.componentInstance.changed.subscribe((list) => emitted.push(list));
  fixture.detectChanges();
  return { host: fixture.nativeElement as HTMLElement, emitted, wanted, fixture };
}

const options = (select: HTMLSelectElement | null): string[] =>
  [...(select?.options ?? [])].map((option) => option.textContent?.trim() ?? '');

describe('fallback list editor', () => {
  it('says the fallback is off with no entry, and adds the first agent', () => {
    const { host, emitted } = render([]);
    expect(host.textContent).toContain('Off: a failed provider ends the message with its error.');
    host.querySelector<HTMLButtonElement>('.add')?.click();
    expect(emitted).toEqual([[{ agent: 'opencode', model: null, effort: null }]]);
  });

  it("offers each agent's models and the picked model's efforts, and reads them once", () => {
    const { host, wanted } = render([
      { agent: 'opencode', model: 'opencode-go/kimi', effort: 'max' },
    ]);
    expect(wanted).toEqual(['opencode -', 'opencode opencode-go/kimi']);
    const model = host.querySelector<HTMLSelectElement>('[aria-label="Model of fallback 1"]');
    expect(options(model)).toEqual(['Its default model', 'Kimi K2', 'GLM 5']);
    expect(model?.value).toBe('opencode-go/kimi');
    const effort = host.querySelector<HTMLSelectElement>(
      '[aria-label="Reasoning effort of fallback 1"]',
    );
    expect(options(effort)).toEqual(['Default effort', 'Low', 'Max']);
    expect(effort?.value).toBe('max');
  });

  it('emits the whole list on each edit: agent, model, effort, order, and removal', () => {
    const first = { agent: 'opencode', model: 'opencode-go/kimi', effort: 'max' };
    const second = { agent: 'codex', model: null, effort: null };
    const { host, emitted } = render([first, second]);
    const pick = (label: string, value: string): void => {
      const select = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`);
      select!.value = value;
      select!.dispatchEvent(new Event('change'));
    };
    pick('Model of fallback 1', 'opencode-go/glm');
    pick('Reasoning effort of fallback 1', '');
    pick('Fallback provider 2', 'opencode');
    host.querySelector<HTMLButtonElement>('[aria-label="Move fallback 2 up"]')?.click();
    host.querySelector<HTMLButtonElement>('[aria-label="Remove fallback 1"]')?.click();
    expect(emitted).toEqual([
      [{ agent: 'opencode', model: 'opencode-go/glm', effort: null }, second],
      [{ ...first, effort: null }, second],
      [first, { agent: 'opencode', model: null, effort: null }],
      [second, first],
      [second],
    ]);
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="Move fallback 1 up"]')?.disabled,
    ).toBe(true);
  });

  it('shows the stored pick until the saved list comes back, so a refused save never lingers', () => {
    const { host, emitted, fixture } = render([
      { agent: 'opencode', model: 'opencode-go/kimi', effort: null },
    ]);
    const model = host.querySelector<HTMLSelectElement>('[aria-label="Model of fallback 1"]')!;
    model.value = 'opencode-go/glm';
    model.dispatchEvent(new Event('change'));
    expect(emitted.at(-1)?.[0]?.model).toBe('opencode-go/glm');
    fixture.detectChanges();
    expect(model.value).toBe('opencode-go/kimi');
    fixture.componentRef.setInput('entries', emitted.at(-1));
    fixture.detectChanges();
    expect(model.value).toBe('opencode-go/glm');
  });

  it('keeps an agent no longer installed, and says it is skipped', () => {
    const { host } = render([{ agent: 'claude', model: 'sonnet', effort: null }]);
    const agent = host.querySelector<HTMLSelectElement>('[aria-label="Fallback provider 1"]');
    expect(options(agent)).toContain('claude (not installed)');
    expect(agent?.value).toBe('claude');
    expect(host.textContent).toContain('Not installed on the host: skipped');
  });

  it('stops adding at six entries', () => {
    const { host } = render(
      Array.from({ length: 6 }, () => ({ agent: 'codex', model: null, effort: null })),
    );
    expect(host.querySelector<HTMLButtonElement>('.add')?.disabled).toBe(true);
  });
});
