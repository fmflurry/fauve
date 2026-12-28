import { computed, Directive, input } from '@angular/core';
import { catalogAgentIds } from '@fauve/shared';

// The Markdown renderer also uses these classes, without Angular templates.
export function harnessLogoClass(agent: string | null | undefined): string {
  const id = agent === 'claude-code' ? 'claude' : agent;
  const logo = catalogAgentIds.find((entry) => entry === id) ?? 'other';
  return `harness-logo harness-logo-${logo}`;
}

@Directive({
  selector: 'fauve-harness-logo',
  host: { 'aria-hidden': 'true', '[class]': 'logo()' },
})
export class HarnessLogo {
  readonly agent = input.required<string | null | undefined>();
  protected readonly logo = computed(() => harnessLogoClass(this.agent()));
}
