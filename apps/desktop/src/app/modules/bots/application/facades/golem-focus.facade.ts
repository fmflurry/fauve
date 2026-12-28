import { Injectable, computed, effect, inject, untracked, type Signal } from '@angular/core';
import { BotsFacade } from '@/modules/bots/application/facades/bots.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import {
  focusSidebar,
  golemFocus,
  type FocusedSidebarView,
} from '@/modules/bots/core/rules/golem-focus';
import { ProjectFocusState, isFocusEmpty } from '@/modules/bots/core/rules/project-focus';
import { sidebarBots } from '@/modules/bots/core/rules/sidebar-sections';

@Injectable()
export class GolemFocusFacade {
  private readonly bots = inject(BotsFacade);
  private readonly tags = inject(TagsFacade);
  private readonly state = inject(ProjectFocusState);

  readonly projects = this.tags.boards;
  readonly narrowed = computed(() => this.focus() !== null);
  private readonly focus = computed(() => golemFocus(this.tags.projects(), this.state.focus()));

  constructor() {
    effect(() => {
      if (!isFocusEmpty(this.state.focus())) {
        untracked(() => this.tags.ensure());
      }
    });
  }

  ensureProjects(): void {
    this.tags.ensure();
  }

  view(query: () => string): Signal<FocusedSidebarView> {
    return computed(() =>
      focusSidebar(
        sidebarBots(this.bots.bots(), this.bots.sections(), query()),
        this.focus(),
        this.bots.selectedBotId(),
      ),
    );
  }
}
