import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { Installer } from './installer.component';

afterEach(() => vi.restoreAllMocks());

it('keeps the guide visible through a client build and shows pairing help when it finishes', async () => {
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json([]))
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
