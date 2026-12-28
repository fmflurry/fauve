import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type GuidePose = 'both' | 'client' | 'server' | 'split' | 'head' | 'wake';

@Component({
  selector: 'fauve-assembly-guide',
  templateUrl: './assembly-guide.component.html',
  styleUrls: ['./assembly-guide.component.css', './assembly-guide.gestures.css'],
  host: { '[attr.data-pose]': 'pose()', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssemblyGuide {
  readonly pose = input<GuidePose>('both');
}
