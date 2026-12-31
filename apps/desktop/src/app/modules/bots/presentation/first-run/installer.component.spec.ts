import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { Installer } from './installer.component';

afterEach(() => vi.restoreAllMocks());

it('keeps the guide visible through a client build and shows pairing help when it finishes', async () => {
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ missing: [], autoUpdate: null }))
    .mockResolvedValueOnce(
      new Response('{"phase":"desktop"}\n{"done":true,"app":"Fauve Client"}\n'),
    );
  const fixture = TestBed.createComponent(Installer);
  const root: HTMLElement = fixture.nativeElement;
  const pose = () => root.querySelector('fauve-assembly-guide')?.getAttribute('data-pose');
  fixture.detectChanges();
  expect(pose()).toBe('server');
  await vi.waitFor(() => expect(fixture.componentInstance.missing()).toEqual([]));
  root.querySelector<HTMLInputElement>('input[value="client"]')!.click();
  fixture.detectChanges();
  expect(pose()).toBe('client');

  const installation = fixture.componentInstance.install();
  fixture.detectChanges();
  expect(pose()).toBe('working');
  const portrait = root.querySelector('fauve-assembly-guide img');
  expect(portrait).toBeTruthy();
  await installation;
  fixture.detectChanges();
  expect(pose()).toBe('wake');
  expect(root.querySelector('fauve-assembly-guide img')).toBe(portrait);
  expect(root.textContent).toContain('Copy the pairing link');
});

it('offers automatic gateway updates only where the wizard can turn them on', async () => {
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) =>
      url === '/check'
        ? Response.json({ missing: [], autoUpdate: false })
        : new Response('{"done":true}\n'),
    );
  const fixture = TestBed.createComponent(Installer);
  const root: HTMLElement = fixture.nativeElement;
  const option = () => root.querySelector<HTMLInputElement>('input[name="auto-update"]');
  const sent = () => new Headers(requests.mock.lastCall?.[1]?.headers).get('x-fauve-auto-update');
  fixture.detectChanges();
  expect(option()).toBeNull();
  await vi.waitFor(() => expect(fixture.componentInstance.autoUpdate()).toBe(false));
  fixture.detectChanges();
  expect(option()?.checked).toBe(false);

  option()!.click();
  await fixture.componentInstance.check();
  fixture.detectChanges();
  expect(option()?.checked).toBe(true);
  fixture.componentInstance.mode.set('client');
  fixture.detectChanges();
  expect(option()).toBeNull();

  fixture.componentInstance.mode.set('server');
  await fixture.componentInstance.install();
  expect(sent()).toBe('on');
});
