import { TestBed } from '@angular/core/testing';
import { glowColors, mossColors, type BotAppearance } from '@fauve/shared';
import { BotAvatar } from './bot-avatar.component';

const nimbus = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';
const pebble = '11111111-2222-4333-8444-555555555555';

describe('BotAvatar', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BotAvatar],
    }).compileComponents();
  });

  function render(id: string, appearance: BotAppearance | null = null) {
    const fixture = TestBed.createComponent(BotAvatar);
    fixture.componentRef.setInput('botId', id);
    fixture.componentRef.setInput('appearance', appearance);
    fixture.detectChanges();
    return fixture;
  }

  it('draws a mechanical golem with a sprout, LED eyes and a powered chest plate', () => {
    const fixture = render(nimbus);
    const root = fixture.nativeElement as HTMLElement;
    const look = fixture.componentInstance.look();
    expect(mossColors).toContain(look.moss);
    expect(glowColors).toContain(look.eyes);
    expect(root.querySelector('.body')?.getAttribute('fill')).toBe(look.color);
    expect(root.querySelector('.moss')?.getAttribute('fill')).toBe(look.moss);
    expect(root.querySelector('.eyes')?.getAttribute('stroke')).toBe(look.eyes);
    expect(root.querySelector('.mark')?.getAttribute('fill')).toBe(look.eyes);
    expect(root.querySelector('.limbs')).not.toBeNull();
    expect(root.style.getPropertyValue('--glow')).toBe(look.eyes);
    expect(root.querySelectorAll('.eyes path')).toHaveLength(2);
    expect(root.querySelectorAll('.limbs circle')).toHaveLength(2);
    expect(root.classList.contains('alive')).toBe(false);
  });

  it('gives two bots different bodies and wakes only the busy one', () => {
    const first = render(nimbus);
    const second = render(pebble);
    const left = first.componentInstance.look();
    const right = second.componentInstance.look();
    expect(left.shape === right.shape && left.color === right.color).toBe(false);
    expect(first.nativeElement.querySelector('.body')?.getAttribute('points')).not.toBe(
      second.nativeElement.querySelector('.body')?.getAttribute('points'),
    );
    first.componentRef.setInput('alive', true);
    first.detectChanges();
    expect((first.nativeElement as HTMLElement).classList.contains('alive')).toBe(true);
    expect((second.nativeElement as HTMLElement).classList.contains('alive')).toBe(false);
  });

  it('draws the saved sprout from the shared parts', () => {
    const saved = { shape: 'round', color: '#123456', moss: '#abcdef', eyes: '#5ee0c8' } as const;
    const crystal = render(nimbus, { ...saved, sprout: 'crystal' }).nativeElement as HTMLElement;
    const shards = crystal.querySelectorAll('.moss polygon');
    expect(shards).toHaveLength(2);
    shards.forEach((shard) => expect(shard.getAttribute('fill')).toBe('#5ee0c8'));

    const leaf = render(nimbus, { ...saved, sprout: 'leaf' }).nativeElement as HTMLElement;
    const leaves = leaf.querySelectorAll('.moss ellipse');
    expect(leaves[1]?.getAttribute('transform')).toBe('rotate(-28 36.4 5.6)');
    expect(leaves[1]?.getAttribute('fill')).toBe('#abcdef');
    expect(leaf.querySelector('.moss path')?.getAttribute('stroke')).toBe('#abcdef');
  });
});
