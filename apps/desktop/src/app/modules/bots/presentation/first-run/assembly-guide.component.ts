import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { InstallMode } from '@/connection/host-setup';

export type GuidePose = InstallMode | 'split' | 'head' | 'wake' | 'working' | 'rest';

@Component({
  selector: 'fauve-assembly-guide',
  // Six views of felineAppearance('fat-chaton') from the desktop stage. Take them again when it is redrawn.
  // Load every pose up front. The installer closes its HTTP listener at completion.
  template: `<span class="portrait">
    <img src="fat-chaton-guide.webp" alt="" width="1560" height="1040" draggable="false" />
  </span>`,
  styleUrl: './assembly-guide.component.css',
  host: { '[attr.data-pose]': 'pose()', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssemblyGuide {
  readonly pose = input<GuidePose>('both');
}
