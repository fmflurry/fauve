import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { messageReactions, type MessageReaction } from '@fauve/shared';

@Component({
  selector: 'fauve-message-reactions',
  host: { class: 'message-reactions' },
  template: `
    @for (reaction of reactions(); track reaction) {
      <button
        type="button"
        [attr.aria-label]="tr('Remove reaction {0}', reaction)"
        (click)="toggled.emit(reaction)"
      >
        {{ reaction }}
      </button>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageReactions {
  protected readonly tr = translate;

  readonly reactions = input.required<readonly MessageReaction[]>();
  readonly toggled = output<MessageReaction>();
}

@Component({
  selector: 'fauve-reaction-choices',
  host: { style: 'display: contents' },
  template: `
    @for (reaction of choices; track reaction) {
      <button type="button" (click)="picked.emit(reaction)">{{ reaction }}</button>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReactionChoices {
  protected readonly choices = messageReactions;
  readonly picked = output<MessageReaction>();
}

@Component({
  selector: 'fauve-message-quick-actions',
  host: { class: 'message-actions', role: 'group', 'aria-label': 'Quick actions' },
  template: `
    <button
      type="button"
      [attr.aria-label]="tr('React')"
      [title]="tr('React')"
      (click)="react.emit()"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
        <path d="M9 10h.01M15 10h.01" />
      </svg>
    </button>
    @if (withReply()) {
      <button
        type="button"
        [attr.aria-label]="tr('Reply')"
        [title]="tr('Reply')"
        (click)="reply.emit()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 8 5 12l5 4" />
          <path d="M5 12h9a5 5 0 0 1 5 5v1" />
        </svg>
      </button>
    }
    @if (saved() !== null) {
      <button
        type="button"
        class="bookmark"
        [attr.aria-label]="saved() ? tr('Remove bookmark') : tr('Save for later')"
        [attr.aria-pressed]="saved()"
        [title]="saved() ? tr('Remove bookmark') : tr('Save for later')"
        [disabled]="saving()"
        (click)="bookmark.emit()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v17l-6-4-6 4z" /></svg>
      </button>
    }
    @if (withMore()) {
      <button
        type="button"
        [attr.aria-label]="tr('More actions')"
        [title]="tr('More')"
        aria-haspopup="menu"
        (click)="more.emit($event)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 12h.01M12 12h.01M18 12h.01" />
        </svg>
      </button>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageQuickActions {
  protected readonly tr = translate;

  readonly withMore = input(false);
  readonly withReply = input(true);
  readonly saved = input<boolean | null>(null);
  readonly saving = input(false);
  readonly bookmark = output();
  readonly react = output();
  readonly reply = output();
  readonly more = output<MouseEvent>();
}
