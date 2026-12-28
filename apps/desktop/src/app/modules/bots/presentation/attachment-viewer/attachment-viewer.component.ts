import { translate } from '@/core/i18n';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EnvironmentInjector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { SafeResourceUrl } from '@angular/platform-browser';
import { closeOnBack } from '@/core/screen-history';
import type { MessageAttachment } from '@fauve/shared';
import { copyHint, copyLabel, type CopyOutcome } from '@/modules/bots/core/rules/attachment-copy';
import {
  textPreviewMaxBytes,
  textView,
  type TextView,
} from '@/modules/bots/core/rules/attachment-view';
import { MarkdownPipe } from '@/modules/bots/presentation/chat-page/markdown.pipe';
import { ZoomableImage } from '@/modules/bots/presentation/attachment-viewer/zoomable-image.component';

type View =
  | { readonly kind: 'loading' | 'gone' | 'none' }
  | { readonly kind: 'image'; readonly url: string }
  | { readonly kind: 'page'; readonly page: SafeResourceUrl }
  | ({ readonly kind: 'text' } & TextView);

let nextId = 0;

@Component({
  selector: 'fauve-attachment-viewer',
  imports: [MarkdownPipe, ZoomableImage],
  templateUrl: './attachment-viewer.component.html',
  styleUrl: './attachment-viewer.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)', '(window:blur)': 'leaveFrame()' },
})
export class AttachmentViewer {
  protected readonly tr = translate;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly appInjector = inject(EnvironmentInjector);
  private readonly returnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  private lastTab = 0;

  readonly id = `attachment-viewer-${++nextId}`;
  readonly file = input.required<MessageAttachment>();
  readonly blob = input.required<Blob | null | undefined>();
  readonly url = input.required<string | null>();
  readonly page = input.required<SafeResourceUrl | null>();
  readonly size = input.required<string>();
  readonly copyState = input<CopyOutcome | null>(null);
  readonly outsideLabel = input<string | null>(null);
  readonly outsideTitle = input<string | null>(null);
  readonly revealText = input<string | null>(null);
  readonly downloadable = input(true);
  readonly openOutside = output();
  readonly reveal = output();
  readonly closed = output();
  readonly download = output();
  readonly copyFile = output();
  readonly richClick = output<Event>();

  readonly copyText = computed(() => copyLabel(this.copyState()));
  readonly copyHint = computed(() => copyHint(this.copyState()));

  private readonly text = signal<TextView | null | undefined>(undefined);

  readonly view = computed<View>(() => {
    const blob = this.blob();
    if (blob === undefined) {
      return { kind: 'loading' };
    }
    if (blob === null) {
      return { kind: 'gone' };
    }
    const file = this.file();
    const url = this.url();
    const page = this.page();
    if (file.kind === 'image') {
      return url === null ? { kind: 'gone' } : { kind: 'image', url };
    }
    if (file.kind === 'html') {
      return page === null ? { kind: 'gone' } : { kind: 'page', page };
    }
    const text = this.text();
    return text === undefined
      ? { kind: 'loading' }
      : text === null
        ? { kind: 'none' }
        : { kind: 'text', ...text };
  });

  constructor() {
    closeOnBack(() => this.close());
    afterNextRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>('.viewer .close')?.focus(),
    );
    effect((onCleanup) => {
      const blob = this.blob();
      const file = this.file();
      this.text.set(undefined);
      if (file.kind !== 'file' || blob === undefined || blob === null) {
        return;
      }
      if (blob.size > textPreviewMaxBytes) {
        this.text.set(null);
        return;
      }
      let current = true;
      onCleanup(() => (current = false));
      blob.arrayBuffer().then(
        (buffer) => {
          if (current) {
            this.text.set(textView(file.name, new Uint8Array(buffer)));
          }
        },
        () => {
          if (current) {
            this.text.set(null);
          }
        },
      );
    });
  }

  close(): void {
    this.closed.emit();
    afterNextRender(
      () => {
        if (this.returnFocus?.isConnected === true) {
          this.returnFocus.focus();
        }
      },
      { injector: this.appInjector },
    );
  }

  leaveFrame(): void {
    const tabbed = Date.now() - this.lastTab < 100;
    if (!tabbed && document.activeElement instanceof HTMLIFrameElement) {
      this.host.nativeElement.querySelector<HTMLElement>('.viewer')?.focus();
    }
  }

  key(event: Event): void {
    if (event instanceof KeyboardEvent && event.key === 'Tab') {
      this.lastTab = Date.now();
    }
    if (event instanceof KeyboardEvent && event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    const stops = [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(
        '.viewer button, .viewer a[href], .viewer [tabindex="0"]',
      ),
    ];
    const first = stops[0];
    const last = stops.at(-1);
    if (
      !(event instanceof KeyboardEvent) ||
      event.key !== 'Tab' ||
      first === undefined ||
      last === undefined
    ) {
      return;
    }
    const active = document.activeElement;
    const outside = !(active instanceof HTMLElement) || !stops.includes(active);
    if (event.shiftKey && (outside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (outside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }
}
