import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { parseUiSpec, type UiSpec } from '@fauve/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickPlay } from '@/modules/bots/core/rules/quick-play';
import { InterfaceStates } from '@/modules/bots/core/rules/quick-play';
import { of } from 'rxjs';
import { BrowserCardFacade } from '@/modules/bots/application/facades/browser-card.facade';
import { BrowserControlFacade } from '@/modules/bots/application/facades/browser-control.facade';
import { BrowserCardUseCase } from '@/modules/bots/application/use-cases/browser-card.use-case';
import { GenUiBrowser } from '@/modules/bots/presentation/gen-ui-browser/gen-ui-browser.component';
import { GenUi, type KeepSecret } from './gen-ui.component';

function spec(value: unknown): UiSpec {
  const parsed = parseUiSpec(JSON.stringify(value));
  if (parsed === null) {
    throw new Error('not a spec');
  }
  return parsed;
}

async function render(
  value: unknown,
  stateKey = 'm1:0',
  imageSrc?: (name: string) => string | null,
  keepSecret?: KeepSecret,
) {
  await TestBed.configureTestingModule({ imports: [GenUi] }).compileComponents();
  const fixture = TestBed.createComponent(GenUi);
  fixture.componentRef.setInput('spec', spec(value));
  fixture.componentRef.setInput('stateKey', stateKey);
  if (imageSrc !== undefined) {
    fixture.componentRef.setInput('imageSrc', imageSrc);
  }
  if (keepSecret !== undefined) {
    fixture.componentRef.setInput('keepSecret', keepSecret);
  }
  const sent: string[] = [];
  fixture.componentInstance.send.subscribe((text) => sent.push(text));
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const update = (
    element: Element | null,
    apply: (input: HTMLInputElement) => void,
    type = 'input',
  ) => {
    const input = element as HTMLInputElement;
    apply(input);
    input.dispatchEvent(new Event(type));
    fixture.detectChanges();
  };
  return { fixture, host, sent, update };
}

const plan = {
  title: 'Team plan',
  state: { seats: 8, plan: 'pro', annual: false, extras: [] },
  ui: [
    { type: 'title', text: 'Team plan', size: 'lg' },
    { type: 'slider', bind: 'seats', label: 'Seats', min: 1, max: 50 },
    { type: 'choice', bind: 'plan', label: 'Plan', options: ['basic', 'pro'] },
    { type: 'toggle', bind: 'annual', label: 'Pay yearly' },
    { type: 'choice', bind: 'extras', multiple: true, options: ['SSO', 'Audit'] },
    {
      type: 'stat',
      label: 'Monthly',
      value: "{seats * (plan == 'pro' ? 29 : 9) * (annual ? 0.8 : 1)}",
    },
    { type: 'text', text: 'Extras: {join(extras)}', visible: '{len(extras) > 0}' },
    { type: 'button', label: 'Order', action: { send: 'Order {seats} {plan} seats' } },
  ],
};

const login = {
  title: 'TaskBoard sign-in',
  ui: [
    {
      type: 'input',
      bind: 'email',
      label: 'Email',
      placeholder: 'you@example.com',
      secret: 'TASKBOARD_EMAIL',
      host: 'App.TaskBoard.example',
    },
    { type: 'input', bind: 'password', label: 'Password', secret: 'TASKBOARD_PASSWORD' },
    { type: 'text', text: 'Ready', visible: "{email != '' && password != ''}" },
    {
      type: 'button',
      label: 'Save',
      action: [{ set: { copied: '{password}' } }, { send: 'Saved {email} and {password}' }],
    },
    { type: 'text', text: 'Copy: {copied}' },
  ],
};

const signup = {
  title: 'Sign-up',
  ui: [
    { type: 'input', bind: 'name', label: 'Name' },
    { type: 'select', bind: 'plan', label: 'Plan', options: ['basic', 'pro'] },
    { type: 'toggle', bind: 'agreed', label: 'I agree' },
    {
      type: 'button',
      label: 'Sign up',
      disabled: "{name == '' || plan == '' || agreed == false}",
      action: { send: '{name} takes {plan}' },
    },
    { type: 'button', label: 'Start over', action: { set: { name: '', plan: null } } },
  ],
};

const booking = {
  title: 'Booking',
  ui: [
    { type: 'slider', bind: 'guests', label: 'Guests', min: 2, max: 9 },
    { type: 'number', bind: 'age', label: 'Age', min: 18 },
    { type: 'choice', bind: 'seats', multiple: true, options: ['window', 'aisle'] },
    { type: 'toggle', bind: 'pets', label: 'With pets' },
    {
      type: 'button',
      label: 'Book',
      disabled: "{guests == '' || age == '' || seats == ''}",
      action: { send: '{guests} guests, {age} years, {join(seats)}' },
    },
    { type: 'button', label: 'Start over', action: { set: { guests: null, pets: '' } } },
  ],
};

const seats = {
  ui: [
    { type: 'choice', bind: 'plan', options: ['solo', 'team'] },
    { type: 'slider', bind: 'seats', min: 1, max: 4, visible: "{plan == 'solo'}" },
    { type: 'slider', bind: 'seats', min: 5, max: 50, visible: "{plan == 'team'}" },
    {
      type: 'button',
      label: 'Order',
      disabled: "{plan == '' || seats == ''}",
      action: { send: 'Plan {plan}, {seats} seats' },
    },
  ],
};

describe('GenUi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  describe('a form nobody filled (ADR 0354)', () => {
    async function open() {
      const view = await render(signup, 'm-signup:0');
      const [submit, reset] = [...view.host.querySelectorAll<HTMLButtonElement>('.ui-button')];
      const select = view.host.querySelector('select') as HTMLSelectElement;
      const pick = (label: string) => {
        select.selectedIndex = [...select.options].findIndex((option) => option.text === label);
        select.dispatchEvent(new Event('change'));
        view.fixture.detectChanges();
      };
      return { ...view, submit: submit as HTMLButtonElement, reset, select, pick };
    }

    it('keeps its button off and sends nothing until every field is filled', async () => {
      const { host, sent, submit, update, pick } = await open();
      expect(submit.disabled).toBe(true);
      submit.click();
      expect(sent).toEqual([]);

      update(host.querySelector('input[type="text"]'), (input) => (input.value = 'Ada'));
      expect(submit.disabled).toBe(true);
      pick('pro');
      expect(submit.disabled).toBe(true);
      update(
        host.querySelector('input[role="switch"]'),
        (input) => (input.checked = true),
        'change',
      );
      expect(submit.disabled).toBe(false);
      submit.click();
      expect(sent).toEqual(['Ada takes pro']);
    });

    it('turns its button off again once a field is cleared', async () => {
      const { host, submit, update, pick } = await open();
      const name = host.querySelector('input[type="text"]');
      update(name, (input) => (input.value = 'Ada'));
      pick('basic');
      update(
        host.querySelector('input[role="switch"]'),
        (input) => (input.checked = true),
        'change',
      );
      expect(submit.disabled).toBe(false);
      update(name, (input) => (input.value = ''));
      expect(submit.disabled).toBe(true);
    });

    it('shows no option as chosen before the owner picks one', async () => {
      const { fixture, reset, select, pick } = await open();
      const labels = () => [...select.options].map((option) => option.text);
      expect(select.selectedOptions[0]?.text).toBe('Choose…');
      expect(select.selectedOptions[0]?.disabled).toBe(true);
      expect(labels()).toEqual(['Choose…', 'basic', 'pro']);

      pick('basic');
      expect(fixture.componentInstance.state()['plan']).toBe('basic');
      expect(select.selectedOptions[0]?.text).toBe('basic');
      expect(labels()).toEqual(['basic', 'pro']);

      pick('pro');
      expect(fixture.componentInstance.state()['plan']).toBe('pro');

      reset?.click();
      fixture.detectChanges();
      expect(select.selectedOptions[0]?.text).toBe('Choose…');
    });

    it('keeps the option on screen when the owner picks twice before a redraw', async () => {
      const { fixture, select } = await open();
      for (const label of ['basic', 'pro']) {
        select.selectedIndex = [...select.options].findIndex((option) => option.text === label);
        select.dispatchEvent(new Event('change'));
        expect(fixture.componentInstance.state()['plan']).toBe(label);
      }
    });
  });

  describe('a form whose controls start empty or drawn (ADR 0354)', () => {
    async function open() {
      const view = await render(booking, 'm-booking:0');
      const [submit, reset] = [...view.host.querySelectorAll<HTMLButtonElement>('.ui-button')];
      const tag = view.host.querySelector<HTMLButtonElement>('.ui-choices button');
      const age = view.host.querySelector('input[type="number"]') as HTMLInputElement;
      const fill = () => {
        view.update(age, (input) => (input.value = '30'));
        tag?.click();
        view.fixture.detectChanges();
      };
      return { ...view, submit: submit as HTMLButtonElement, reset, tag, age, fill };
    }

    it('sends the value a slider is drawn with, even when nobody moved it', async () => {
      const { host, sent, submit, fill } = await open();
      expect(host.querySelector('output')?.textContent).toBe('2');
      fill();
      submit.click();
      expect(sent).toEqual(['2 guests, 30 years, window']);
    });

    it('draws an empty number field and keeps the button off until it has a number', async () => {
      const { fixture, submit, update, age, fill } = await open();
      expect(age.value).toBe('');
      expect(submit.disabled).toBe(true);
      fill();
      expect(submit.disabled).toBe(false);

      update(age, (input) => (input.value = ''));
      expect(fixture.componentInstance.state()['age']).toBe(null);
      expect(age.value).toBe('');
      expect(submit.disabled).toBe(true);
    });

    it('keeps the last number while the owner types one that is not complete', async () => {
      const { fixture, update, age, fill } = await open();
      fill();
      Object.defineProperty(age, 'validity', { value: { badInput: true } });
      update(age, (input) => (input.value = ''));
      expect(fixture.componentInstance.state()['age']).toBe(30);
    });

    it('turns the button off again once a choice of many has nothing left', async () => {
      const { fixture, submit, tag, fill } = await open();
      fill();
      expect(submit.disabled).toBe(false);
      tag?.click();
      fixture.detectChanges();
      expect(submit.disabled).toBe(true);
    });

    it('puts a control back to what it draws when an action empties it', async () => {
      const { fixture, host, reset, update } = await open();
      update(host.querySelector('input[type="range"]'), (input) => (input.value = '7'));
      update(
        host.querySelector('input[role="switch"]'),
        (input) => (input.checked = true),
        'change',
      );
      expect(fixture.componentInstance.scope()).toMatchObject({ guests: 7, pets: true });
      reset?.click();
      expect(fixture.componentInstance.scope()).toMatchObject({ guests: 2, pets: false });
    });

    const press = (host: HTMLElement, label: string) => {
      [...host.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === label)
        ?.click();
    };

    it('sends the value of the slider on screen when two share a name', async () => {
      const { fixture, host, sent } = await render(seats);
      expect(host.querySelector<HTMLButtonElement>('.ui-button')?.disabled).toBe(true);
      for (const [plan, start] of [
        ['solo', '1'],
        ['team', '5'],
      ] as const) {
        press(host, plan);
        fixture.detectChanges();
        expect(host.querySelector('output')?.textContent).toBe(start);
        expect(host.querySelector<HTMLInputElement>('input[type="range"]')?.value).toBe(start);
        press(host, 'Order');
      }
      expect(sent).toEqual(['Plan solo, 1 seats', 'Plan team, 5 seats']);
    });

    it('sends nothing for a slider that is not on screen', async () => {
      const { fixture, host, sent } = await render({
        ui: [
          seats.ui[0],
          { type: 'slider', bind: 'seats', min: 5, visible: "{plan == 'team'}" },
          {
            type: 'button',
            label: 'Order',
            action: { send: "Plan {plan}{seats == '' ? '' : ', ' + seats + ' seats'}" },
          },
        ],
      });
      for (const plan of ['solo', 'team', 'solo']) {
        press(host, plan);
        fixture.detectChanges();
        press(host, 'Order');
      }
      expect(sent).toEqual(['Plan solo', 'Plan team, 5 seats', 'Plan solo']);
    });

    it('moves an untouched slider along with the field its lowest value comes from', async () => {
      const { host, sent, update } = await render({
        ui: [
          { type: 'slider', bind: 'low', min: 1, max: 9 },
          { type: 'slider', bind: 'high', min: '{low}', max: 9 },
          { type: 'button', label: 'Order', action: { send: '{low} to {high}' } },
        ],
      });
      const drawn = () => [...host.querySelectorAll('output')].map((each) => each.textContent);
      expect(drawn()).toEqual(['1', '1']);
      update(host.querySelector('input[type="range"]'), (input) => (input.value = '5'));
      expect(drawn()).toEqual(['5', '5']);
      press(host, 'Order');
      expect(sent).toEqual(['5 to 5']);
    });

    it('lets a number field be cleared when a slider shares its name', async () => {
      const { fixture, host, update } = await render({
        state: { qty: 7 },
        ui: [
          { type: 'slider', bind: 'qty', min: 1, max: 50 },
          { type: 'number', bind: 'qty' },
        ],
      });
      const field = host.querySelector('input[type="number"]') as HTMLInputElement;
      expect(field.value).toBe('7');
      update(field, (input) => (input.value = ''));
      expect(field.value).toBe('');
      expect(host.querySelector('output')?.textContent).toBe('1');
      expect(fixture.componentInstance.scope()['qty']).toBe(1);
    });

    it('draws a field empty when its name is one every object has', async () => {
      const { host } = await render({
        ui: [{ type: 'input', bind: 'constructor', label: 'Constructor' }],
      });
      expect(host.querySelector('input')?.value).toBe('');
    });
  });

  describe('a secret input (ADR 0227)', () => {
    const email = 'owner@example.com';
    const password = 'Hunter2-taskboard!';

    async function fill(keep?: KeepSecret) {
      const view = await render(login, 'm-login:0', undefined, keep);
      const fields = [...view.host.querySelectorAll<HTMLInputElement>('input.ui-secret')];
      view.update(fields[0] ?? null, (input) => (input.value = email));
      view.update(fields[1] ?? null, (input) => (input.value = password));
      return { ...view, fields };
    }

    const click = async (fixture: Awaited<ReturnType<typeof render>>['fixture']) => {
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('.ui-button')
        ?.click();
      await fixture.whenStable();
      fixture.detectChanges();
    };

    describe('bound to a computer (ADR 0243)', () => {
      const mini = '11111111-1111-4111-8111-111111111111';
      const unlock = {
        ui: [
          {
            type: 'input',
            bind: 'password',
            label: 'Mac mini password',
            secret: 'MAC_MINI_PASSWORD',
            computer: mini,
          },
          { type: 'button', label: 'Save', action: { send: 'Saved {password}' } },
        ],
      };

      it('names the computer and stores the value for it alone', async () => {
        const keep = vi.fn<KeepSecret>(async () => undefined);
        const view = await render(unlock, 'm-unlock:0', undefined, keep);
        view.fixture.componentRef.setInput('computerName', (id: string) =>
          id === mini ? 'Mac mini' : null,
        );
        view.fixture.detectChanges();
        const line = view.host.querySelector('.ui-secret-host');
        expect(line?.textContent?.trim()).toBe('🖥️ For Mac mini');
        expect(line?.classList.contains('ui-secret-computer')).toBe(true);
        expect(line?.classList.contains('ui-secret-host-none')).toBe(false);
        const field = view.host.querySelector<HTMLInputElement>('input.ui-secret');
        expect(field?.type).toBe('password');
        view.update(field, (input) => (input.value = 'Mini-Login-2026!'));
        await click(view.fixture);
        expect(keep.mock.calls).toEqual([
          ['MAC_MINI_PASSWORD', 'Mini-Login-2026!', { computer: mini }],
        ]);
        expect(view.sent).toEqual(['Saved {{secrets.MAC_MINI_PASSWORD}}']);
        expect(view.host.textContent).not.toContain('Mini-Login-2026!');
      });

      it('shows the id while the computer is not known', async () => {
        const view = await render(unlock, 'm-unlock-unknown:0', undefined, async () => undefined);
        expect(view.host.querySelector('.ui-secret-host')?.textContent?.trim()).toBe(
          `🖥️ For the computer ${mini}`,
        );
      });
    });

    it('is a masked field with no autocomplete, and its state holds only the reference', async () => {
      const { host, fields, fixture } = await fill(async () => undefined);
      expect(fields.map((field) => [field.type, field.getAttribute('autocomplete')])).toEqual([
        ['password', 'off'],
        ['password', 'off'],
      ]);
      expect(host.textContent).toContain('Ready');
      const state = TestBed.inject(InterfaceStates).get('m-login:0');
      expect(state).toMatchObject({
        email: '{{secrets.TASKBOARD_EMAIL}}',
        password: '{{secrets.TASKBOARD_PASSWORD}}',
      });
      expect(JSON.stringify(state)).not.toContain(password);
      expect(JSON.stringify(fixture.componentInstance.state())).not.toContain(email);
    });

    it('stores every value before it sends, and the message names only the references', async () => {
      const order: string[] = [];
      const keep = vi.fn(async (name: string) => {
        order.push(`keep ${name}`);
      });
      const { fixture, host, sent } = await fill(keep);
      fixture.componentInstance.send.subscribe(() => order.push('send'));
      await click(fixture);
      expect(keep.mock.calls).toEqual([
        ['TASKBOARD_EMAIL', email, { hosts: ['app.taskboard.example'] }],
        ['TASKBOARD_PASSWORD', password, null],
      ]);
      expect(order).toEqual(['keep TASKBOARD_EMAIL', 'keep TASKBOARD_PASSWORD', 'send']);
      expect(sent).toEqual([
        'Saved {{secrets.TASKBOARD_EMAIL}} and {{secrets.TASKBOARD_PASSWORD}}',
      ]);
      const fields = [...host.querySelectorAll<HTMLInputElement>('input.ui-secret')];
      expect(fields.map((field) => field.value)).toEqual(['', '']);
      expect(host.textContent).toContain('Copy: {{secrets.TASKBOARD_PASSWORD}}');
      expect(host.textContent).toContain("Stored in this agent's vault as TASKBOARD_PASSWORD");
      expect(host.innerHTML).not.toContain(password);
      expect(host.innerHTML).not.toContain(email);
    });

    it('sends nothing and shows an error when a value does not store', async () => {
      const keep = vi.fn(async (name: string) => {
        if (name === 'TASKBOARD_PASSWORD') {
          throw new Error('Network down');
        }
      });
      const { fixture, host, sent } = await fill(keep);
      await click(fixture);
      expect(sent).toEqual([]);
      expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
        'The secret was not stored, so nothing was sent. Network down',
      );
      expect(host.textContent).not.toContain(password);
    });

    it('shows under each field the site its credential is for, or says no site is named', async () => {
      const { host } = await fill(async () => undefined);
      const notes = [...host.querySelectorAll('.ui-secret-host')].map((note) =>
        note.textContent?.trim(),
      );
      expect(notes).toEqual([
        '🌐 For app.taskboard.example',
        "🌐 No site named: it goes to the page this agent's browser has open",
      ]);
      expect(host.querySelectorAll('.ui-secret-host-none')).toHaveLength(1);
    });

    it('lists every host a secret input names', async () => {
      const { host: many } = await render({
        ui: [
          {
            type: 'input',
            bind: 'k',
            label: 'Key',
            secret: 'API_KEY',
            host: ['a.example.com', 'b.example.com'],
          },
        ],
      });
      expect(many.querySelector('.ui-secret-host')?.textContent?.trim()).toBe(
        '🌐 For a.example.com, b.example.com',
      );
    });

    it('refuses to send a secret where no vault is wired', async () => {
      const { fixture, host, sent } = await fill();
      await click(fixture);
      expect(sent).toEqual([]);
      expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
        'This chat cannot store a secret, so nothing was sent.',
      );
    });

    describe('submitted again with names already stored (ADR 0240)', () => {
      const amazonEmail = 'owner@example.fr';
      const amazonPassword = 'Amaz0n-pass!2026';
      const amazon = (kind: 'email' | 'text' | 'password') => ({
        ui: [
          {
            type: 'input',
            bind: 'email',
            label: 'Email',
            secret: 'AMAZON_EMAIL',
            kind,
            host: 'www.amazon.fr',
          },
          {
            type: 'input',
            bind: 'password',
            label: 'Password',
            secret: 'AMAZON_PASSWORD',
            host: 'www.amazon.fr',
          },
          { type: 'button', label: 'Save', action: { send: 'Saved {email} and {password}' } },
        ],
      });
      const refs = 'Saved {{secrets.AMAZON_EMAIL}} and {{secrets.AMAZON_PASSWORD}}';

      async function type(
        view: Awaited<ReturnType<typeof render>>,
        values: { email: string; password: string },
      ) {
        const at = (name: string) =>
          view.host.querySelector<HTMLInputElement>(`input[data-secret="${name}"]`);
        view.update(at('AMAZON_EMAIL'), (input) => (input.value = values.email));
        view.update(at('AMAZON_PASSWORD'), (input) => (input.value = values.password));
      }

      it.each(['email', 'text', 'password'] as const)(
        'kind %s: both submits store first and send only references',
        async (kind) => {
          const keep = vi.fn(async () => undefined);
          const view = await render(amazon(kind), `m-amazon-${kind}:0`, undefined, keep);
          await type(view, { email: amazonEmail, password: amazonPassword });
          await click(view.fixture);
          await type(view, { email: amazonEmail, password: amazonPassword });
          await click(view.fixture);
          expect(keep.mock.calls).toEqual([
            ['AMAZON_EMAIL', amazonEmail, { hosts: ['www.amazon.fr'] }],
            ['AMAZON_PASSWORD', amazonPassword, { hosts: ['www.amazon.fr'] }],
            ['AMAZON_EMAIL', amazonEmail, { hosts: ['www.amazon.fr'] }],
            ['AMAZON_PASSWORD', amazonPassword, { hosts: ['www.amazon.fr'] }],
          ]);
          expect(view.sent).toEqual([refs, refs]);
          expect(view.host.innerHTML).not.toContain(amazonPassword);
          expect(view.host.innerHTML).not.toContain(amazonEmail);
        },
      );

      it('a second card of the same form, later, stores again before it sends', async () => {
        const first = vi.fn<KeepSecret>(async () => undefined);
        const morning = await render(amazon('email'), 'm-0902:0', undefined, first);
        await type(morning, { email: amazonEmail, password: amazonPassword });
        await click(morning.fixture);
        TestBed.resetTestingModule();

        const second = vi.fn<KeepSecret>(async () => undefined);
        const afternoon = await render(amazon('email'), 'm-1530:0', undefined, second);
        await type(afternoon, { email: amazonEmail, password: 'New-pass-1530' });
        await click(afternoon.fixture);
        expect(second.mock.calls.map(([name]) => name)).toEqual([
          'AMAZON_EMAIL',
          'AMAZON_PASSWORD',
        ]);
        expect(afternoon.sent).toEqual([refs]);
      });

      it('sends nothing when the second vault write fails, and shows why', async () => {
        let calls = 0;
        const keep = vi.fn(async () => {
          calls += 1;
          if (calls > 2) {
            throw new Error('Gateway unreachable');
          }
        });
        const view = await render(amazon('email'), 'm-amazon-fail:0', undefined, keep);
        await type(view, { email: amazonEmail, password: amazonPassword });
        await click(view.fixture);
        await type(view, { email: amazonEmail, password: amazonPassword });
        await click(view.fixture);
        expect(view.sent).toEqual([refs]);
        expect(view.host.querySelector('.ui-secret-error')?.textContent?.trim()).toBe(
          'The secret was not stored, so nothing was sent. Gateway unreachable',
        );
        expect(view.host.innerHTML).not.toContain(amazonPassword);
      });

      it('refuses a message that would quote a typed secret, storing and sending nothing', async () => {
        const keep = vi.fn(async () => undefined);
        const view = await render(
          {
            ui: [
              { type: 'input', bind: 'pw', label: 'Password', secret: 'AMAZON_PASSWORD' },
              { type: 'input', bind: 'note', label: 'Note' },
              { type: 'button', label: 'Save', action: { send: 'Saved {pw} ({note})' } },
            ],
          },
          'm-quote:0',
          undefined,
          keep,
        );
        const [secret, plain] = [...view.host.querySelectorAll<HTMLInputElement>('input')];
        view.update(secret ?? null, (input) => (input.value = amazonPassword));
        view.update(plain ?? null, (input) => (input.value = `again ${amazonPassword}`));
        await click(view.fixture);
        expect(keep).not.toHaveBeenCalled();
        expect(view.sent).toEqual([]);
        expect(view.host.querySelector('.ui-secret-error')?.textContent?.trim()).toBe(
          'This message would show a secret in the chat, so nothing was stored or sent.',
        );
      });

      it('draws no field for a password kind the golem forgot to name', async () => {
        const { host } = await render({
          ui: [
            { type: 'input', bind: 'password', label: 'Password', kind: 'password' },
            { type: 'text', text: 'Other' },
          ],
        });
        expect(host.querySelector('input')).toBeNull();
      });
    });

    describe('kinds (ADR 0236)', () => {
      const kinds = {
        ui: [
          { type: 'input', bind: 'pw', label: 'Password', secret: 'SITE_PASSWORD' },
          {
            type: 'input',
            bind: 'mail',
            label: 'Email',
            secret: 'SITE_EMAIL',
            kind: 'email',
            host: 'site.example.com',
          },
          { type: 'input', bind: 'user', label: 'Member id', secret: 'SITE_USER', kind: 'text' },
          {
            type: 'button',
            label: 'Save',
            action: { send: 'Saved {pw}, {mail} and {user}' },
          },
        ],
      };
      const values: Record<string, string> = {
        SITE_PASSWORD: 'Hunter2-site!',
        SITE_EMAIL: 'owner@example.com',
        SITE_USER: 'member-48213',
      };

      async function fillKinds(
        keep: KeepSecret | undefined,
        overrides: Record<string, string> = {},
      ) {
        const view = await render(kinds, 'm-kinds:0', undefined, keep);
        const typed: Record<string, string> = { ...values, ...overrides };
        for (const field of view.host.querySelectorAll<HTMLInputElement>('input.ui-secret')) {
          view.update(field, (input) => (input.value = typed[field.dataset['secret'] ?? ''] ?? ''));
        }
        return view;
      }

      const field = (host: HTMLElement, name: string) =>
        host.querySelector<HTMLInputElement>(`input[data-secret="${name}"]`);

      it('masks a password, and shows email and text in clear with the right keyboard', async () => {
        const { host } = await render(kinds);
        const attrs = (name: string) => {
          const input = field(host, name);
          return [
            input?.type,
            input?.getAttribute('inputmode'),
            input?.getAttribute('autocomplete'),
            input?.getAttribute('autocapitalize'),
            input?.getAttribute('spellcheck'),
          ];
        };
        expect(attrs('SITE_PASSWORD')).toEqual(['password', null, 'off', 'off', 'false']);
        expect(attrs('SITE_EMAIL')).toEqual(['email', 'email', 'email', 'off', 'false']);
        expect(attrs('SITE_USER')).toEqual(['text', null, 'off', 'off', 'false']);
        expect(host.querySelectorAll('.ui-secret-eye')).toHaveLength(1);
        expect(host.querySelectorAll('.ui-secret-host')).toHaveLength(3);
        expect(host.querySelector('.ui-secret-host')?.textContent).toContain('No site named');
        expect(host.querySelectorAll('.ui-secret-host')[1]?.textContent?.trim()).toBe(
          '🌐 For site.example.com',
        );
      });

      it('shows and hides a password with the eye button', async () => {
        const { fixture, host } = await render(kinds);
        const eye = host.querySelector<HTMLButtonElement>('.ui-secret-eye');
        eye?.click();
        fixture.detectChanges();
        expect(field(host, 'SITE_PASSWORD')?.type).toBe('text');
        expect(eye?.getAttribute('aria-pressed')).toBe('true');
        eye?.click();
        fixture.detectChanges();
        expect(field(host, 'SITE_PASSWORD')?.type).toBe('password');
      });

      it('never puts any kind of value in the state or the sent message', async () => {
        const keep = vi.fn(async () => undefined);
        const { fixture, host, sent } = await fillKinds(keep);
        const state = JSON.stringify(TestBed.inject(InterfaceStates).get('m-kinds:0'));
        await click(fixture);
        expect(keep.mock.calls).toEqual([
          ['SITE_PASSWORD', values['SITE_PASSWORD'], null],
          ['SITE_EMAIL', values['SITE_EMAIL'], { hosts: ['site.example.com'] }],
          ['SITE_USER', values['SITE_USER'], null],
        ]);
        expect(sent).toEqual([
          'Saved {{secrets.SITE_PASSWORD}}, {{secrets.SITE_EMAIL}} and {{secrets.SITE_USER}}',
        ]);
        for (const value of Object.values(values)) {
          expect(sent.join('\n')).not.toContain(value);
          expect(state).not.toContain(value);
          expect(host.innerHTML).not.toContain(value);
        }
      });

      it('blocks an email with no @ or no domain, with an inline error, and stores nothing', async () => {
        for (const bad of ['owner.example.com', 'owner@example', 'owner@ example.com']) {
          TestBed.resetTestingModule();
          const keep = vi.fn(async () => undefined);
          const { fixture, host, sent } = await fillKinds(keep, { SITE_EMAIL: bad });
          await click(fixture);
          expect(keep).not.toHaveBeenCalled();
          expect(sent).toEqual([]);
          const error = host.querySelector('.ui-secret-invalid');
          expect(error?.getAttribute('role')).toBe('alert');
          expect(error?.textContent).toContain('does not look like an email address');
          expect(field(host, 'SITE_EMAIL')?.getAttribute('aria-invalid')).toBe('true');
        }
      });

      it('shows the email error on leaving the field and clears it once fixed', async () => {
        const keep = vi.fn(async () => undefined);
        const { fixture, host, sent, update } = await fillKinds(keep, {
          SITE_EMAIL: 'owner.example.com',
        });
        update(field(host, 'SITE_EMAIL'), () => undefined, 'blur');
        expect(host.querySelector('.ui-secret-invalid')).not.toBeNull();
        update(field(host, 'SITE_EMAIL'), (input) => (input.value = 'owner@example.com'));
        expect(host.querySelector('.ui-secret-invalid')).toBeNull();
        await click(fixture);
        expect(keep).toHaveBeenCalledTimes(3);
        expect(sent).toHaveLength(1);
      });
    });

    it('draws no field for a secret name that is not UPPER_SNAKE', async () => {
      const { host } = await render({
        ui: [
          { type: 'input', bind: 'p', label: 'Password', secret: 'taskboard_password' },
          { type: 'text', text: 'Other' },
        ],
      });
      expect(host.querySelector('input')).toBeNull();
      expect(host.textContent).toContain('Other');
    });
  });

  it('recomputes the answer as the owner moves the controls, with no message', async () => {
    const { host, sent, update } = await render(plan);
    const stat = (): string => host.querySelector('.ui-stat strong')?.textContent?.trim() ?? '';
    expect(host.querySelector('[role="heading"]')?.textContent?.trim()).toBe('Team plan');
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe('Team plan');
    expect(stat()).toBe('232');

    update(host.querySelector('input[type="range"]'), (input) => (input.value = '10'));
    expect(stat()).toBe('290');
    expect(host.querySelector('output')?.textContent).toBe('10');

    const basic = Array.from(host.querySelectorAll<HTMLButtonElement>('.ui-choices button')).find(
      (button) => button.textContent?.trim() === 'basic',
    );
    basic?.click();
    TestBed.inject(QuickPlay);
    update(host.querySelector('input[role="switch"]'), (input) => (input.checked = true), 'change');
    expect(stat()).toBe('72');
    expect(basic?.getAttribute('aria-pressed')).toBe('true');
    expect(sent).toEqual([]);
  });

  it('shows a component only while its visible expression holds, and binds a list', async () => {
    const { fixture, host } = await render(plan);
    expect(host.querySelector('.ui-text')).toBeNull();
    const sso = Array.from(host.querySelectorAll<HTMLButtonElement>('.ui-choices button')).find(
      (button) => button.textContent?.trim() === 'SSO',
    );
    sso?.click();
    fixture.detectChanges();
    expect(host.querySelector('.ui-text')?.textContent).toContain('Extras: SSO');
    sso?.click();
    fixture.detectChanges();
    expect(host.querySelector('.ui-text')).toBeNull();
  });

  it('sends the message its button builds from the state', async () => {
    const { host, sent } = await render(plan);
    host.querySelector<HTMLButtonElement>('.ui-button')?.click();
    expect(sent).toEqual(['Order 8 pro seats']);
  });

  it('keeps what the owner set for the same message when drawn again', async () => {
    const first = await render(plan, 'kept:0');
    first.update(first.host.querySelector('input[type="range"]'), (input) => (input.value = '20'));
    first.fixture.destroy();
    const second = TestBed.createComponent(GenUi);
    second.componentRef.setInput('spec', spec(plan));
    second.componentRef.setInput('stateKey', 'kept:0');
    second.detectChanges();
    expect(second.nativeElement.querySelector('.ui-stat strong')?.textContent?.trim()).toBe('580');
  });

  it('runs set, copy, and open actions', async () => {
    const write = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const { fixture, host } = await render({
      state: { n: 1 },
      ui: [
        { type: 'stat', label: 'n', value: '{n}' },
        { type: 'button', label: 'Add', action: { set: { n: '{n + 1}' } } },
        { type: 'button', label: 'Copy', action: { copy: 'n={n}' } },
        { type: 'button', label: 'Docs', action: { open: 'https://example.com/{n}' } },
        { type: 'button', label: 'Song', action: { open: 'https://youtu.be/aaaaaaaaaaa' } },
      ],
    });
    const buttons = host.querySelectorAll<HTMLButtonElement>('.ui-button');
    buttons[0]?.click();
    fixture.detectChanges();
    expect(host.querySelector('.ui-stat strong')?.textContent?.trim()).toBe('2');
    buttons[1]?.click();
    await Promise.resolve();
    fixture.detectChanges();
    expect(write).toHaveBeenCalledWith('n=2');
    expect(buttons[1]?.textContent?.trim()).toBe('Copied');
    await new Promise((resolve) => setTimeout(resolve, 1600));
    fixture.detectChanges();
    expect(buttons[1]?.textContent?.trim()).toBe('Copy');
    buttons[2]?.click();
    expect(open).toHaveBeenCalledWith('https://example.com/2', '_blank', 'noopener');
    buttons[3]?.click();
    expect(TestBed.inject(QuickPlay).current()?.id).toBe('aaaaaaaaaaa');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('draws tables, charts, lists, progress, inputs, and selects', async () => {
    const { fixture, host, update } = await render({
      state: { name: 'Ada', size: 'M', qty: 2, notes: '' },
      ui: [
        {
          type: 'grid',
          columns: 2,
          children: [
            { type: 'input', bind: 'name', label: 'Name' },
            { type: 'input', bind: 'notes', label: 'Notes', multiline: true },
            { type: 'number', bind: 'qty', label: 'Qty', min: 1 },
            {
              type: 'select',
              bind: 'size',
              label: 'Size',
              options: [
                { label: 'Small', value: 'S' },
                { label: 'Medium', value: 'M' },
              ],
            },
          ],
        },
        { type: 'text', text: 'Hi {name}, size {size}, qty {qty}', tone: 'muted' },
        {
          type: 'table',
          columns: ['item', { label: 'Cost', value: '{item.price * qty}' }],
          rows: [{ item: 'Tea', price: 3 }],
        },
        {
          type: 'chart',
          data: [
            { label: 'A', value: 2 },
            { label: 'B', value: 4 },
          ],
          unit: 'h',
        },
        { type: 'chart', kind: 'line', data: [1, 3, 2] },
        { type: 'list', items: '{range(1, 3)}', item: 'Step {item}', ordered: true },
        { type: 'list', items: ['x', 'y'] },
        { type: 'progress', value: '{qty * 10}', max: 100, label: 'Done' },
        { type: 'badge', text: 'New', tone: 'accent' },
        { type: 'divider' },
        { type: 'row', children: [{ type: 'card', title: 'Card', subtitle: 'Sub', children: [] }] },
        { type: 'column', children: [] },
        { type: 'each', items: ['a', 'b'], children: [{ type: 'text', text: '#{index} {item}' }] },
      ],
    });
    update(host.querySelector('input[type="text"]'), (input) => (input.value = 'Grace'));
    update(host.querySelector('input[type="number"]'), (input) => (input.value = '3'));
    update(host.querySelector('textarea'), (input) => (input.value = 'thanks'));
    const select = host.querySelector('select') as HTMLSelectElement;
    expect(select.selectedIndex).toBe(1);
    select.selectedIndex = 0;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(host.querySelector('.ui-text')?.textContent).toContain('Hi Grace, size S, qty 3');
    expect(Array.from(host.querySelectorAll('td')).map((cell) => cell.textContent)).toEqual([
      'Tea',
      '9',
    ]);
    expect(host.querySelector('.ui-bars')?.getAttribute('aria-label')).toBe('A: 2h, B: 4h');
    expect(host.querySelector('polyline')?.getAttribute('points')).toBe(
      '0.00,26.33 50.00,1.00 100.00,13.67',
    );
    expect(Array.from(host.querySelectorAll('ol li')).map((li) => li.textContent?.trim())).toEqual([
      'Step 1',
      'Step 2',
    ]);
    expect(host.querySelectorAll('ul li')).toHaveLength(2);
    expect(host.querySelector('progress')?.getAttribute('value')).toBe('30');
    expect(host.querySelector('.ui-badge.tone-accent')?.textContent).toBe('New');
    expect(host.querySelector('.ui-card-title')?.textContent).toBe('Card');
    expect(host.textContent).toContain('#1 b');
  });

  it('opens an attached image in the viewer when the chat offers one, and only then', async () => {
    const plain = await render(
      { ui: [{ type: 'image', attachment: 'chart.png', alt: 'Sales' }] },
      'img:1',
      () => 'blob:chart',
    );
    expect(plain.host.querySelector('button.ui-image-open')).toBeNull();
    expect(plain.host.querySelector('img.ui-image')).not.toBeNull();
    TestBed.resetTestingModule();

    const { fixture, host } = await render(
      {
        ui: [
          { type: 'image', attachment: 'charts/chart.png', alt: 'Sales' },
          { type: 'image', attachment: 'gone.png', alt: 'Missing' },
        ],
      },
      'img:2',
      (name) => (name === 'charts/chart.png' ? 'blob:chart' : null),
    );
    const opened: string[] = [];
    fixture.componentRef.setInput('imageOpen', (name: string) => opened.push(name));
    fixture.detectChanges();
    const button = host.querySelector<HTMLButtonElement>('button.ui-image-open');
    expect(button?.getAttribute('aria-label')).toBe('Open Sales');
    expect(button?.querySelector('img')?.getAttribute('src')).toBe('blob:chart');
    expect(host.querySelectorAll('button.ui-image-open')).toHaveLength(1);
    button?.click();
    expect(opened).toEqual(['charts/chart.png']);
  });

  it('draws an attached image by name, a YouTube card, and a web link', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const { host } = await render(
      {
        ui: [
          { type: 'image', attachment: 'chart.png', alt: 'Sales' },
          { type: 'image', attachment: 'gone.png', alt: 'Missing' },
          { type: 'youtube', video: 'https://youtu.be/aaaaaaaaaaa', title: 'Talk' },
          { type: 'youtube', video: 'https://example.com' },
          { type: 'link', label: 'Docs', url: 'https://example.com/docs' },
          { type: 'link', label: 'Bad', url: 'javascript:alert(1)' },
          { type: 'text', text: 'See [site](https://example.com/x)' },
        ],
      },
      'img:0',
      (name) => (name === 'chart.png' ? 'blob:chart' : null),
    );
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:chart');
    expect(host.querySelector('.ui-image-missing')?.textContent).toBe('Missing');
    expect(host.querySelectorAll('fauve-youtube-card')).toHaveLength(1);
    expect(host.querySelectorAll('.ui-link')).toHaveLength(1);
    host.querySelector<HTMLAnchorElement>('.ui-link')?.click();
    host.querySelector<HTMLAnchorElement>('.ui-text a')?.click();
    expect(open.mock.calls.map((call) => call[0])).toEqual([
      'https://example.com/docs',
      'https://example.com/x',
    ]);
  });

  it('draws a mail button that opens the web link in a browser, never mailto: (ADR 0259)', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const webUrl = 'https://mail.google.com/mail/u/0/#search/rfc822msgid%3Aa%40b.example';
    const { host, fixture } = await render(
      {
        ui: [
          { type: 'mail', messageId: '<a@b.example>', webUrl, subject: 'Invoice' },
          { type: 'mail', messageId: 'a@b.example', webUrl: 'mailto:a@b.example' },
        ],
      },
      'mail:0',
    );
    const buttons = host.querySelectorAll<HTMLButtonElement>('fauve-gen-ui-mail button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent?.trim()).toBe('Open in my mail app');
    buttons[0]?.click();
    fixture.detectChanges();
    expect(open).toHaveBeenCalledWith(webUrl, '_blank', 'noopener,noreferrer');
    expect(host.textContent).toContain('Opened its web link.');
  });

  it('opens a flagged email from its web link, with Apple Mail beside it on a Mac (ADR 0260)', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const agent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15');
    const id = 'AM0PR02MB1@AM0PR02MB1.eurprd02.prod.outlook.com';
    const web = 'https://outlook.office.com/mail/deeplink/read/AAMkAD%3D';
    const { host } = await render({
      state: { flagged: { messageId: `<${id}>`, webLink: web } },
      ui: [
        { type: 'link', label: '✉️ Ouvrir le mail', mail: '{flagged}' },
        { type: 'link', label: 'Nothing', mail: { webLink: 'javascript:alert(1)' } },
        { type: 'button', label: 'Open', action: { 'open-mail': '{flagged}' } },
      ],
    });
    expect(host.querySelectorAll('.ui-mail')).toHaveLength(1);
    const main = host.querySelector<HTMLAnchorElement>('.ui-mail-open');
    expect(main?.textContent).toBe('✉️ Ouvrir le mail');
    expect(main?.getAttribute('href')).toBe(web);
    const apple = host.querySelector<HTMLAnchorElement>('.ui-mail-apple');
    expect(apple?.getAttribute('href')).toBe(`message:%3C${id}%3E`);
    main?.click();
    host.querySelector<HTMLButtonElement>('button')?.click();
    expect(open.mock.calls.map((call) => call[0])).toEqual([web, web]);
    agent.mockRestore();
  });

  it('draws no mail link off an Apple device when only a Message-ID is known', async () => {
    const agent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    const { host } = await render({
      ui: [{ type: 'link', label: 'Mail', mail: { messageId: '<a1@mail.example.com>' } }],
    });
    expect(host.querySelectorAll('.ui-mail, .ui-link')).toHaveLength(0);
    agent.mockRestore();
  });

  describe('the browser card (ADR 0256)', () => {
    async function renderCard(botId: string | null) {
      const reads: string[] = [];
      await TestBed.configureTestingModule({ imports: [GenUi] }).compileComponents();
      // A spec that ran before in this worker can have compiled GenUi with the real card.
      TestBed.overrideComponent(GenUi, {
        remove: { imports: [GenUiBrowser] },
        add: { imports: [GenUiBrowser] },
      });
      TestBed.overrideComponent(GenUiBrowser, {
        set: {
          providers: [
            BrowserCardFacade,
            {
              provide: BrowserControlFacade,
              useValue: {
                shown: signal(null),
                phase: () => null,
                changing: () => false,
                error: () => null,
              },
            },
            {
              provide: BrowserCardUseCase,
              useValue: {
                read: (id: string) => {
                  reads.push(id);
                  return of({
                    open: true,
                    url: 'https://example.com/',
                    title: 'Example',
                    thumbnail: null,
                    noThumbnail: 'unavailable',
                  });
                },
              },
            },
          ],
        },
      });
      const fixture = TestBed.createComponent(GenUi);
      fixture.componentRef.setInput(
        'spec',
        spec({ type: 'browser', url: 'https://example.com/', secrets: ['SITE_PASSWORD'] }),
      );
      fixture.componentRef.setInput('stateKey', 'b:0');
      fixture.componentRef.setInput('botId', botId);
      const sent: string[] = [];
      fixture.componentInstance.send.subscribe((text) => sent.push(text));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return { host: fixture.nativeElement as HTMLElement, reads, sent };
    }

    it("draws the golem's browser from one line, lazily, and passes its messages on", async () => {
      const { host, reads, sent } = await renderCard('bot-1');
      const card = host.querySelector('fauve-gen-ui-browser');
      expect(card).not.toBeNull();
      expect(reads).toEqual(['bot-1']);
      expect(card?.querySelector('.title')?.textContent).toContain('Example');
      expect(card?.querySelector<HTMLInputElement>('[aria-label="Address"]')?.value).toBe(
        'https://example.com/',
      );
      expect(card?.textContent).toContain('Fill from the vault');
      card?.querySelector<HTMLButtonElement>('form button.primary')?.click();
      expect(sent).toEqual([
        'Open "https://example.com/" in your browser with browser_open, then tell me in a line or two what the page shows.',
      ]);
    });

    it('draws nothing where the golem is not known', async () => {
      const { host, reads } = await renderCard(null);
      expect(host.querySelector('fauve-gen-ui-browser')).toBeNull();
      expect(reads).toEqual([]);
    });
  });
});
