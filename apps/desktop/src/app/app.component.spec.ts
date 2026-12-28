import { DesktopUpdates } from './core/desktop-updates';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from './app.component';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('offers a restart for a ready update and keeps it staged on Later', () => {
    const fixture = TestBed.createComponent(App);
    const updates = TestBed.inject(DesktopUpdates);
    const restart = vi.spyOn(updates, 'restart').mockResolvedValue();
    updates.ready.set('2.3.4');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('Fauve 2.3.4');
    const button = host.querySelector<HTMLButtonElement>('.update-notice button')!;
    button.click();
    expect(restart).toHaveBeenCalledExactlyOnceWith(button);
    host.querySelector<HTMLButtonElement>('.update-notice button:last-child')!.click();
    fixture.detectChanges();
    expect(host.querySelector('.update-notice')).toBeNull();
    expect(updates.ready()).toBe('2.3.4');
  });

  it('creates the shell', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('opens Settings on ⌘ , and Ctrl ,', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    const urls: string[] = [];
    const navigate = vi.spyOn(router, 'navigateByUrl').mockImplementation(async (url) => {
      urls.push(String(url));
      return true;
    });
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ',' }));
    expect(urls).toEqual(['/settings', '/settings']);
    navigate.mockRestore();
  });

  it('renders the router outlet', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).not.toBeNull();
  });
});
