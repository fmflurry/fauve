import { splitLearnedSkills } from '@/modules/bots/presentation/chat-page/learned-skills';

describe('splitLearnedSkills', () => {
  it('takes each learned or updated skill line out of the reply', () => {
    const content = [
      'Done, I made the bot.',
      '',
      `Learned skill doctor_golem__routine_on_create: ${JSON.stringify('When a "job" runs\non a schedule…')}`,
      `Updated skill greet: ${JSON.stringify('Say hi.')}`,
    ].join('\n');
    expect(splitLearnedSkills(content)).toEqual({
      markdown: 'Done, I made the bot.',
      skills: [
        { name: 'doctor_golem__routine_on_create', updated: false },
        { name: 'greet', updated: true },
      ],
      memorySaved: false,
    });
  });

  it('takes a replaced or merged skill line out of the reply (ADR 0234)', () => {
    const content = [
      'Noted.',
      `Replaced skill nimbus__old with nimbus__dates: ${JSON.stringify('Use ISO dates.')}`,
      `Merged into nimbus__tone: ${JSON.stringify('Keep it short.')}`,
    ].join('\n');
    expect(splitLearnedSkills(content)).toEqual({
      markdown: 'Noted.',
      skills: [
        { name: 'nimbus__dates', updated: false },
        { name: 'nimbus__tone', updated: true },
      ],
      memorySaved: false,
    });
  });

  it('leaves a line that only mentions a learned skill in the text', () => {
    const content = 'I said Learned skill greet: "hi" earlier.\nLearned skill Bad: "x"';
    expect(splitLearnedSkills(content)).toEqual({
      markdown: content,
      skills: [],
      memorySaved: false,
    });
  });

  it('takes the saved memory line out of the reply', () => {
    const content = 'Noted, Leo turns 6 in June.\n\nSaved memory.\n\nCreated agent Ledger.';
    expect(splitLearnedSkills(content)).toEqual({
      markdown: 'Noted, Leo turns 6 in June.\n\n\nCreated agent Ledger.',
      skills: [],
      memorySaved: true,
    });
    expect(splitLearnedSkills('Saved memory.')).toEqual({
      markdown: '',
      skills: [],
      memorySaved: true,
    });
  });

  it('leaves a line that only mentions a saved memory in the text', () => {
    const content = 'I printed "Saved memory." before.\nSaved memory. Then more.';
    expect(splitLearnedSkills(content)).toEqual({
      markdown: content,
      skills: [],
      memorySaved: false,
    });
  });
});
