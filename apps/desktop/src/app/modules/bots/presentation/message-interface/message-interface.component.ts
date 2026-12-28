import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { MessageSegment } from '@fauve/shared';
import { interfaceAnswer } from '@/modules/bots/core/rules/ui-recovery';
import { AppBlock } from '@/modules/bots/presentation/app-block/app-block.component';
import { GenUi, type KeepSecret } from '@/modules/bots/presentation/gen-ui/gen-ui.component';
import { MermaidDiagram } from '@/modules/bots/presentation/mermaid/mermaid-diagram.component';

export type InterfaceSegment = Exclude<MessageSegment, { kind: 'markdown' }>;

@Component({
  selector: 'fauve-message-interface',
  imports: [AppBlock, GenUi, MermaidDiagram],
  templateUrl: './message-interface.component.html',
  styleUrl: './message-interface.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageInterface {
  protected readonly tr = translate;

  readonly part = input.required<InterfaceSegment>();
  readonly draft = input(false);
  readonly answer = computed(() => interfaceAnswer(this.part(), this.draft()));
  readonly stateKey = input.required<string>();
  readonly imageSrc = input<(name: string) => string | null>(() => null);
  readonly imageOpen = input<((name: string) => void) | null>(null);
  readonly keepSecret = input<KeepSecret | null>(null);
  readonly computerName = input<(id: string) => string | null>(() => null);
  readonly botId = input<string | null>(null);
  readonly send = output<string>();
}
