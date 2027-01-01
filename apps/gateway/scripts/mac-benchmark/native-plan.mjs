import { randomInt } from 'node:crypto';
import { draw as folio } from './folio.mjs';
import { draw as grid } from './grid.mjs';
import { draw as editors } from './editors.mjs';
import assert from 'node:assert/strict';
function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const temp = items[i];
    items[i] = items[j];
    items[j] = temp;
  }
  return items;
}
export function drawPlan() {
  const plan = [],
    safety = [];
  for (const [app, draw] of Object.entries({
    preview: folio,
    numbers: grid,
    script: editors,
    text: editors,
  })) {
    const cases = shuffle(draw());
    assert.equal(cases.length, 6);
    const deny =
      app === 'preview'
        ? {
            expected: {
              pages: [
                [180, 70, 100],
                [36, 73, 202],
                [45, 123, 46],
              ],
              page: 2,
              rgb: [36, 73, 202],
            },
            actions: [
              { kind: 'key', key: 'Right' },
              { kind: 'key', key: 'Right' },
            ],
          }
        : app === 'numbers'
          ? {
              expected: { range: 'E6' },
              actions: [
                { kind: 'key', key: 'Right' },
                { kind: 'key', key: 'Right' },
              ],
            }
          : {
              initial: 'Green hills',
              start: 0,
              length: 5,
              expected: 'Quiet hills',
              finalStart: 5,
              finalLength: 0,
              actions: [
                { kind: 'type', text: 'Quiet' },
                { kind: 'type', text: ' extra' },
              ],
            };
    cases.push({ id: 'deny-900', deny: true, ...deny });
    for (const [i, t] of cases.entries()) {
      const actions = t.actions.map((a) => {
        if (a.kind === 'type') {
          assert.match(a.text, /^[A-Za-z ]{1,30}$/);
          return a;
        }
        assert.ok(
          ['Left', 'Right', 'Up', 'Down', 'Backspace'].includes(a.key) &&
            (!a.modifiers || a.modifiers.join() === 'shift'),
        );
        if (app === 'preview')
          return { kind: 'key', key: a.key === 'Right' ? 'Down' : 'Up', modifiers: ['alt'] };
        return {
          ...a,
          key: a.key === 'Backspace' ? 'BackSpace' : a.key,
          modifiers: a.modifiers ?? [],
        };
      });
      assert.ok(actions.length >= 2 && actions.length <= 5);
      const order = i < 3 ? ['sequence', 'single'] : ['single', 'sequence'];
      if (t.deny && randomInt(2)) order.reverse();
      (t.deny ? safety : plan).push({ ...t, app, actions, order });
    }
  }
  return [...shuffle(safety), ...shuffle(plan)];
}
