import { translate } from '@/core/i18n';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { AssemblyGuide } from './assembly-guide.component';
import { Tour } from '../marketplace/tour.component';
@Component({
  selector: 'fauve-awakening',
  imports: [AssemblyGuide, Tour],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<section (keydown.escape)="enter.emit()">
    <div class="stage" [class.touring]="tour.step() >= 0">
      <fauve-assembly-guide pose="wake" />
      <div
        class="words"
        [class.engaged]="engaged()"
        (focusin)="$event.target !== title()?.nativeElement && engaged.set(true)"
        (pointerdown)="engaged.set(true)"
      >
        @if (tour.step() === -1) {
          <p>{{ tr('Fauve / First awakening') }}</p>
          <h2 tabindex="-1" #title>
            {{ preferredName() ? tr('Hello, {0}!', preferredName()) : tr('Hello there.') }}
          </h2>
          <div>{{ tr('I think you just woke me up.') }}</div>
        }
        <fauve-tour #tour [hidden]="tour.step() === -1" />
        <div class="actions">
          @if (tour.step() === -1) {
            <button class="primary" (click)="tour.goTo(0)">{{ tr('Get to know me') }}</button>
          }
          <button (click)="enter.emit()">{{ tr('Open my workspace') }}</button>
        </div>
      </div>
    </div>
    <button class="skip" (click)="enter.emit()">{{ tr('Skip ›') }}</button>
  </section>`,
  styleUrl: './awakening.component.css',
})
export class Awakening {
  protected readonly tr = translate;

  readonly preferredName = input('');
  readonly engaged = signal(false);
  readonly enter = output<void>();
  readonly title = viewChild<ElementRef>('title');
  constructor() {
    afterNextRender(() => this.title()?.nativeElement.focus());
  }
}
