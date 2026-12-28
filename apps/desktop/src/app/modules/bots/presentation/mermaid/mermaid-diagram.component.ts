import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  effect,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';

/** Shared by every diagram: Mermaid removes the element that already has the id it draws with. */
let nextId = 0;

@Component({
  selector: 'fauve-mermaid',
  templateUrl: './mermaid-diagram.component.html',
  styleUrl: './mermaid-diagram.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MermaidDiagram {
  protected readonly tr = translate;

  readonly source = input.required<string>();

  protected readonly state = signal<'drawing' | 'drawn' | 'failed'>('drawing');
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');
  private drawnFor: string | null = null;

  constructor() {
    effect(() => {
      const source = this.source();
      untracked(() => void this.draw(source));
    });
    afterNextRender(() => void this.draw(this.source()));
  }

  private palette(element: HTMLElement): Record<string, string> {
    const style = getComputedStyle(element);
    const read = (name: string, fallback: string): string =>
      style.getPropertyValue(name).trim() || fallback;
    return {
      background: read('--bg', '#12141a'),
      primaryColor: read('--bg-raised', '#1b1e26'),
      primaryTextColor: read('--text', '#e8eaf0'),
      primaryBorderColor: read('--line', '#3a3f4b'),
      lineColor: read('--muted', '#9aa2b1'),
      secondaryColor: read('--bg-hover', '#242833'),
      tertiaryColor: read('--bg-sidebar', '#171a20'),
      fontFamily: read('--font-sans', 'system-ui, sans-serif'),
      fontSize: '14px',
    };
  }

  private async draw(source: string): Promise<void> {
    const element = this.host()?.nativeElement;
    if (element === undefined || this.drawnFor === source) {
      return;
    }
    this.drawnFor = source;
    if (source.trim().length === 0) {
      this.state.set('failed');
      return;
    }
    this.state.set('drawing');
    const id = `fauve-mermaid-${nextId++}`;
    try {
      const { default: mermaid } = await import('mermaid/dist/mermaid.esm.min.mjs');
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: this.palette(element),
      });
      const { svg } = await mermaid.render(id, source);
      element.innerHTML = svg;
      this.state.set('drawn');
    } catch {
      document.getElementById(`d${id}`)?.remove();
      element.replaceChildren();
      this.state.set('failed');
    }
  }
}
