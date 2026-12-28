import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GatewayConnection } from '@/connection/gateway-connection';
import { AppBlock } from './app-block.component';

async function render(url = 'http://127.0.0.1:4937') {
  await TestBed.configureTestingModule({
    imports: [AppBlock],
    providers: [{ provide: GatewayConnection, useValue: { url: signal(url) } }],
  }).compileComponents();
  const fixture = TestBed.createComponent(AppBlock);
  fixture.componentRef.setInput('source', '<button id="go">Go</button><script>1</script>');
  fixture.componentRef.setInput('title', 'Drum Lab');
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const button = (label: string): HTMLButtonElement | undefined =>
    Array.from(host.querySelectorAll('button')).find((each) => each.textContent?.trim() === label);
  return { fixture, host, button };
}

describe('AppBlock', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('runs nothing until the owner presses Run, and shows the code on request', async () => {
    const { fixture, host, button } = await render();
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('.app-title')?.textContent).toBe('Drum Lab');
    button('Code')?.click();
    fixture.detectChanges();
    expect(host.querySelector('.app-source')?.textContent).toContain('<button id="go">');
    expect(button('Hide code')?.getAttribute('aria-expanded')).toBe('true');
  });

  it("runs the app in a sandbox without same-origin, on the gateway's runner page", async () => {
    const { fixture, host, button } = await render();
    button('Run')?.click();
    fixture.detectChanges();
    const frame = host.querySelector('iframe');
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame?.getAttribute('src')).toBe('http://127.0.0.1:4937/embed/app');
    button('Stop')?.click();
    fixture.detectChanges();
    expect(host.querySelector('iframe')).toBeNull();
  });

  it('hands the app over once to its own frame, and takes its height', async () => {
    const { fixture, host, button } = await render();
    button('Run')?.click();
    fixture.detectChanges();
    const frame = host.querySelector('iframe') as HTMLIFrameElement;
    const target = frame.contentWindow as Window;
    const post = vi.spyOn(target, 'postMessage');

    window.dispatchEvent(new MessageEvent('message', { data: { fauveAppReady: true } }));
    expect(post).not.toHaveBeenCalled();

    window.dispatchEvent(
      new MessageEvent('message', { data: { fauveAppReady: true }, source: target }),
    );
    window.dispatchEvent(
      new MessageEvent('message', { data: { fauveAppReady: true }, source: target }),
    );
    expect(post).toHaveBeenCalledTimes(1);
    const [payload, origin] = post.mock.calls[0] as [Record<string, unknown>, string];
    expect(payload['fauveApp']).toBe('<button id="go">Go</button><script>1</script>');
    expect(payload['theme']).toMatchObject({ '--fauve-accent': expect.any(String) });
    expect(origin).toBe('*');

    window.dispatchEvent(
      new MessageEvent('message', { data: { fauveAppHeight: 480 }, source: target }),
    );
    window.dispatchEvent(new MessageEvent('message', { data: 'noise', source: target }));
    fixture.detectChanges();
    expect(frame.style.height).toBe('480px');
  });

  it('cannot run on a server address that is not http', async () => {
    const { button } = await render('tauri://localhost');
    expect(button('Run')?.disabled).toBe(true);
  });
});
