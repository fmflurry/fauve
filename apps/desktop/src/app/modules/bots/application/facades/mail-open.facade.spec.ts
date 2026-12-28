import { TestBed } from '@angular/core/testing';
import type { UiMail } from '@fauve/shared';
import { Subject, type Observable } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { MailOpenFacade } from '@/modules/bots/application/facades/mail-open.facade';
import { MailOpenUseCase } from '@/modules/bots/application/use-cases/mail-open.use-case';
import type { MailOpenOutcome } from '@/modules/bots/core/rules/mail-open';

const mail: UiMail = {
  label: 'Open in my mail app',
  messageId: 'a@b.example',
  webUrl: null,
  subject: 'Invoice',
  from: '',
};

class FakeOpens {
  reply = new Subject<MailOpenOutcome>();
  asked: UiMail[] = [];
  open(given: UiMail): Observable<MailOpenOutcome> {
    this.asked.push(given);
    this.reply = new Subject<MailOpenOutcome>();
    return this.reply;
  }
}

function setup() {
  const useCase = new FakeOpens();
  TestBed.configureTestingModule({
    providers: [MailOpenFacade, { provide: MailOpenUseCase, useValue: useCase }],
  });
  return { facade: TestBed.inject(MailOpenFacade), useCase };
}

describe('MailOpenFacade (ADR 0259)', () => {
  it('opens the email and keeps where it opened, by email', () => {
    const { facade, useCase } = setup();
    expect(facade.outcome('id:a@b.example')).toBeNull();
    facade.open(mail);
    expect(useCase.asked).toEqual([mail]);
    expect(facade.opening('id:a@b.example')).toBe(true);
    useCase.reply.next('outlook');
    useCase.reply.complete();
    expect(facade.opening('id:a@b.example')).toBe(false);
    expect(facade.outcome('id:a@b.example')).toBe('outlook');
    expect(facade.failed('id:a@b.example')).toBe(false);
  });

  it('says when it did not open', () => {
    const { facade, useCase } = setup();
    facade.open(mail);
    useCase.reply.error(new Error('failed'));
    expect(facade.failed('id:a@b.example')).toBe(true);
    expect(facade.opening('id:a@b.example')).toBe(false);
  });
});
