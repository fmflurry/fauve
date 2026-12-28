import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'fauve-server-assembly',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  templateUrl: './server-assembly.component.html',
})
export class ServerAssembly {}
