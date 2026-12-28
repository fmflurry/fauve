import { translate } from '@/core/i18n';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Bot } from '@fauve/shared';
import type { CallTask } from '../../core/ports/voice.port';
import { GolemPortrait } from '../golem-portrait/golem-portrait.component';

@Component({
  selector: 'fauve-call-tasks',
  imports: [GolemPortrait],
  templateUrl: './call-tasks.component.html',
  styleUrl: './call-tasks.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CallTasks {
  protected readonly tr = translate;

  readonly tasks = input.required<readonly CallTask[]>();
  readonly workers = input.required<readonly Bot[]>();
  readonly taskState: Record<CallTask['state'], string> = {
    get sending() {
      return translate('Sending');
    },
    get running() {
      return translate('Working');
    },
    get queued() {
      return translate('Queued');
    },
    get approval() {
      return translate('Approval needed');
    },
    done: 'Done',
    failed: 'Failed',
    get choice() {
      return translate('Choose in chat');
    },
    get unconfirmed() {
      return translate('Check chat');
    },
    get steered() {
      return translate('Added to task');
    },
  };
  readonly taskList = computed(() => {
    const rows = this.tasks().map((task) => ({
      ...task,
      worker: this.workers().find((worker) => worker.id === task.workerId),
      active: ['sending', 'running', 'queued', 'approval', 'choice'].includes(task.state),
    }));
    const active = rows.filter((task) => task.active);
    const recent = rows
      .filter((task) => !task.active)
      .slice(-2)
      .reverse();
    return { count: active.length, rows: active.length ? active : recent };
  });
}
