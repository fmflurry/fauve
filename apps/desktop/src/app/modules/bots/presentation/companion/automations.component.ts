import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import type { AutomationRow } from '@fauve/shared';
import { AutomationsFacade } from '../../application/facades/automations.facade';
import { BotsFacade } from '../../application/facades/bots.facade';
import { CompanionFacade } from '../../application/facades/companion.facade';
import { SheetDialog } from '../sheet-dialog/sheet-dialog.component';
import { RegionShortcut } from '../../infrastructure/adapters/region-shortcut';

@Component({
  selector: 'fauve-automations',
  imports: [SheetDialog, DatePipe],
  providers: [AutomationsFacade, RegionShortcut],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './automations.component.html',
  styleUrl: './automations.component.css',
})
export class Automations {
  protected readonly tr = translate;

  protected readonly feed = inject(AutomationsFacade);
  protected readonly screen = inject(RegionShortcut);
  protected readonly bots = inject(BotsFacade);
  protected readonly mascot = inject(CompanionFacade);
  readonly ask = output<string>();
  readonly region = output<File>();
  readonly available = computed(() => !!this.feed.view());
  readonly notice = computed(() => {
    const v = this.feed.view();
    const pending = v?.plans.find((p) => p.status === 'pending');
    return pending
      ? translate('Review · ') + pending.draft.name
      : (v?.suggestions[0]?.title ??
          (v?.savings.length ? translate('Review potential savings') : null));
  });
  protected readonly shown = signal(false);
  protected readonly redact = signal(true);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private start: { x: number; y: number } | null = null;
  constructor() {
    effect(() => {
      this.mascot.server();
      this.mascot.id();
      untracked(() => {
        this.shown.set(false);
        this.screen.clear();
      });
    });
    effect(() => {
      const image = this.screen.image(),
        canvas = this.canvas()?.nativeElement;
      if (!image || !canvas) return;
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d')?.drawImage(image, 0, 0);
    });
  }
  open() {
    this.shown.set(true);
    this.feed.request();
  }
  protected prompt(text: string) {
    this.shown.set(false);
    this.ask.emit(text);
  }
  protected accept(e: Event, plan: AutomationRow) {
    e.preventDefault();
    const form = new FormData(e.currentTarget as HTMLFormElement);
    const schedule = form.get('schedule');
    this.feed.request({
      kind: 'approve',
      id: plan.id,
      prompt: String(form.get('prompt')),
      ...(schedule ? { schedule: String(schedule) } : {}),
    });
  }
  protected frequency(schedule: string) {
    const daily = /^(\d+) (\d+) \* \* (\*|1-5)$/.exec(schedule);
    if (daily)
      return (
        (daily[3] === '*' ? translate('Daily') : translate('Weekdays')) +
        ' at ' +
        String(daily[2]).padStart(2, '0') +
        ':' +
        String(daily[1]).padStart(2, '0') +
        ' UTC'
      );
    const minutes = /^\*\/(\d+) \* \* \* \*$/.exec(schedule);
    if (minutes) return translate('Every ') + minutes[1] + ' minutes';
    if (schedule === '0 * * * *') return translate('Every hour');
    return schedule + ' UTC';
  }
  protected cancelStroke() {
    this.start = null;
  }
  protected download(plan: AutomationRow) {
    const d = plan.draft;
    if (d.kind !== 'skill') return;
    this.save(
      'SKILL.md',
      '---\nname: ' +
        d.name +
        '\ndescription: ' +
        JSON.stringify(d.prompt.split('\n')[0]) +
        '\n---\n\n' +
        d.prompt +
        '\n',
    );
  }
  protected save(filename: string, content: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  protected point(e: PointerEvent, end: boolean) {
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) * canvas.width) / rect.width,
      y = ((e.clientY - rect.top) * canvas.height) / rect.height;
    if (!end) {
      this.start = { x, y };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    const from = this.start;
    this.start = null;
    const ctx = canvas.getContext('2d');
    if (!ctx || !from) return;
    if (this.redact()) {
      ctx.fillStyle = '#111';
      ctx.fillRect(from.x, from.y, x - from.x, y - from.y);
    } else {
      ctx.strokeStyle = '#ff493e';
      ctx.lineWidth = Math.max(3, canvas.width / 220);
      ctx.strokeRect(from.x, from.y, x - from.x, y - from.y);
    }
  }
  protected reset() {
    const image = this.screen.image();
    if (image) this.canvas()?.nativeElement.getContext('2d')?.drawImage(image, 0, 0);
  }
  protected attach() {
    const image = this.screen.image();
    this.canvas()?.nativeElement.toBlob((blob) => {
      if (!blob || !image || image !== this.screen.image()) return;
      this.region.emit(new File([blob], 'selection.png', { type: 'image/png' }));
      this.screen.clear();
      this.shown.set(false);
    });
  }
}
