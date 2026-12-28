import { ChangeDetectionStrategy, Component, input } from '@angular/core';
@Component({
  selector: 'fauve-telegraph',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    '[class.connected]': 'connected()',
    '[class.ready]': 'ready()',
    '[class.error]': 'failed()',
    '[class.busy]': 'busy()',
  },
  template: `<div class="terminal"><i></i><b></b></div>
    <div class="wire">
      @if (!connected()) {
        <div class="tumblers">
          @for (slot of slots; track slot) {
            <span [class.filled]="slot < count()"></span>
          }
        </div>
      } @else {
        <strong>✓</strong>
      }
    </div>
    <div class="terminal gateway"><i></i><i></i><i></i></div>`,
  styles: `
    :host {
      display: flex;
      align-items: center;
      padding: 1rem clamp(0.8rem, 4vw, 2rem);
      background: radial-gradient(ellipse at center, #352a22, transparent 70%), #17171b;
      border-radius: 1rem;
      --light: #ffb455;
      min-height: 4rem;
    }
    .terminal {
      width: 3.3rem;
      display: grid;
      gap: 3px;
      padding: 5px;
      border: 2px solid #131316;
      background: linear-gradient(125deg, #d2ac7e, #98582e 60%, #ffb669);
      border-radius: 8px;
      box-shadow: 0 4px #09090c;
    }
    i {
      display: block;
      background: linear-gradient(145deg, #35353e, #111116);
      height: 12px;
      border-radius: 3px;
      box-shadow: 0 1px #ffbc70;
    }
    i:before {
      content: '';
      display: block;
      width: 6px;
      height: 6px;
      translate: 5px 3px;
      background: var(--light);
      border-radius: 50%;
      box-shadow: 0 0 7px var(--light);
    }
    .terminal:first-child i {
      height: 31px;
    }
    .terminal:first-child i:before {
      border-radius: 0;
      background: none;
      box-shadow: none;
      border: solid var(--light);
      border-width: 2px 2px 0 0;
      rotate: 45deg;
      translate: 12px 12px;
    }
    b {
      margin: 0 -10px -8px;
      height: 6px;
      border: 2px solid #18181c;
      background: #af8058;
      border-radius: 4px;
    }
    .gateway {
      opacity: 0.42;
      filter: grayscale(1);
    }
    :host(.ready) .gateway,
    :host(.connected) .gateway {
      opacity: 1;
      filter: none;
    }
    .wire {
      flex: 1;
      position: relative;
      display: grid;
      place-items: center;
    }
    .wire:before {
      content: '';
      position: absolute;
      inset: 50% 0 auto;
      height: 2px;
      background: repeating-linear-gradient(90deg, var(--light) 0 5px, transparent 5px 9px);
    }
    .tumblers {
      position: relative;
      display: flex;
      gap: 3px;
      padding: 5px;
      border-radius: 7px;
      background: #0f0f14;
    }
    span {
      width: clamp(0.65rem, 2.4vw, 1.35rem);
      height: 2rem;
      background: linear-gradient(#29282e, #524e50, #28272c);
      border-radius: 4px;
      display: grid;
      place-items: center;
    }
    span:before {
      content: '';
      width: 5px;
      height: 5px;
      background: #1a181b;
      border-radius: 50%;
    }
    span.filled {
      background: linear-gradient(#8d4e2a, #ffe0a2, #b66c36);
    }
    :host(.connected) {
      --light: #69fcdc;
    }
    :host(.connected) .wire:before {
      background: var(--light);
      box-shadow: 0 0 0.5rem var(--light);
    }
    strong {
      z-index: 1;
      background: #143934;
      color: var(--light);
      padding: 0.3rem 0.6rem;
      border: 1px solid;
      border-radius: 50%;
    }
    :host(.error) {
      --light: #ff756c;
    }
    @media (prefers-reduced-motion: no-preference) {
      .gateway {
        transition: opacity 0.45s;
      }
      span.filled {
        animation: roll 0.32s ease-out;
      }
      :host(.busy) .wire:before {
        animation: send 0.42s infinite linear;
      }
      :host(.connected) strong {
        animation: roll 0.5s ease-out;
      }
    }
    @keyframes roll {
      from {
        transform: perspective(40px) rotateX(-90deg);
      }
    }
    @keyframes send {
      to {
        background-position: 18px;
      }
    }
  `,
})
export class Telegraph {
  readonly slots = [0, 1, 2, 3, 4, 5, 6, 7];
  readonly ready = input(false);
  readonly failed = input(false);
  readonly busy = input(false);
  readonly connected = input(false);
  readonly count = input(0);
}
