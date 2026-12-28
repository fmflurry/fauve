import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { chefGolemId, doctorGolemId, golemTemplates } from '@fauve/shared';
import { BotAvatar } from '../bot-avatar/bot-avatar.component';
import { mcpPresets } from './mcp-presets';

@Component({
  selector: 'fauve-tour-preview',
  imports: [BotAvatar],
  templateUrl: './tour-preview.component.html',
  styleUrls: ['./tour-preview.component.css', './tour-preview.motion.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TourPreview {
  protected readonly tr = translate;

  readonly scene = input.required<'team' | 'channel' | 'tools' | 'routine' | 'control'>();
  readonly chef = chefGolemId;
  readonly medic = doctorGolemId;
  readonly writer = golemTemplates.find((golem) => golem.id === 'writer')?.appearance ?? null;
  readonly github = mcpPresets[0];
}
