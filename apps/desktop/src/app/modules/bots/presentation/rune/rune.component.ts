import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const runes = {
  camera:
    'M4 8h3.5L9 5.5h6L16.5 8H20q1 0 1 1v9q0 1-1 1H4q-1 0-1-1V9q0-1 1-1ZM12 16.5a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6Z',
  photo:
    'M5 4.5h14q1.5 0 1.5 1.5v12q0 1.5-1.5 1.5H5q-1.5 0-1.5-1.5V6Q3.5 4.5 5 4.5ZM4 17l5-5 4 4 2.5-2.5L20 18M15.5 9.5h.01',
  file: 'M7 3.5h7l4.5 4.5v11q0 1.5-1.5 1.5H7q-1.5 0-1.5-1.5V5Q5.5 3.5 7 3.5ZM14 3.5V8h4.5M9 13h6M9 16.5h4',
  microphone:
    'M12 3.5a2.8 2.8 0 0 1 2.8 2.8v5a2.8 2.8 0 0 1-5.6 0v-5A2.8 2.8 0 0 1 12 3.5ZM5.8 11.2a6.2 6.2 0 0 0 12.4 0M12 17.4v3.1',
  history: 'M4 12a8 8 0 1 1 2.7 6M4 6.5V12h5.5M12 8v4.2l3 1.8',
  memory:
    'M12 4.5a3 3 0 0 0-5.6 1.2A3.3 3.3 0 0 0 4.7 11a3.4 3.4 0 0 0 2 5.6A3 3 0 0 0 12 18.5ZM12 4.5a3 3 0 0 1 5.6 1.2 3.3 3.3 0 0 1 1.7 5.3 3.4 3.4 0 0 1-2 5.6 3 3 0 0 1-5.3 1.9ZM12 4.5v14',
  work: 'M12 3.5l8 4.2-8 4.2-8-4.2ZM4 12.2l8 4.2 8-4.2M4 16.4l8 4.1 8-4.1',
  search: 'M10.8 17.1a6.3 6.3 0 1 0 0-12.6 6.3 6.3 0 0 0 0 12.6ZM15.4 15.4 20 20',
  golems:
    'M6.5 8h11q2 0 2 2v6.5q0 2-2 2h-11q-2 0-2-2V10q0-2 2-2ZM9.2 12v2.2M14.8 12v2.2M12 8V4.5M2.5 12v3M21.5 12v3',
  usage: 'M6.34 18.66A8 8 0 1 1 17.66 18.66M12 13l3.5-3.5M11 13a1 1 0 1 0 2 0a1 1 0 1 0-2 0Z',
  settings:
    'M4 7h9M18 7h2M4 17h2M11 17h9M15.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8.5 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  spark: 'M12 3.5l2.1 6.4 6.4 2.1-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1Z',
} as const;

export type Rune = keyof typeof runes;

/** A line drawing in a small hollow, at the head of a menu entry. */
@Component({
  selector: 'fauve-rune',
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="drawing()" /></svg>`,
  styleUrl: './rune.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RuneMark {
  readonly name = input.required<Rune>();
  protected readonly drawing = computed(() => runes[this.name()]);
}
