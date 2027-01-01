import { randomInt } from 'node:crypto';

const pick = (values) => values[randomInt(values.length)];
const type = (text) => ({ kind: 'type', text });
const press = (key, count = 1, shift = false) =>
  Array.from({ length: count }, () =>
    shift ? { kind: 'key', key, modifiers: ['shift'] } : { kind: 'key', key },
  );

function sentence() {
  const color = pick(['gray', 'brown', 'black', 'white', 'golden']);
  const animal = pick(['fox', 'otter', 'rabbit', 'badger', 'mouse', 'hare']);
  const verb = pick(['sat', 'ran', 'hid', 'lay']);
  const prep = pick(['by', 'in', 'near']);
  const place = pick(['meadow', 'forest', 'garden', 'orchard', 'valley']);
  const subject = `The ${color} ${animal}`;
  const setting = `the ${place}.`;
  const initial = `${subject} ${verb} ${prep} ${setting}`;
  return { color, animal, verb, prep, place, subject, setting, initial };
}

function insertDescription({ initial, place }) {
  const startOfPlace = initial.lastIndexOf(place);
  const distance = randomInt(1, 4);
  const description = pick(['shady ', 'green ', 'quiet ', 'sunny ']);
  return {
    id: 'insert-description',
    initial,
    start: startOfPlace + distance,
    length: 0,
    actions: [...press('Left', distance), type(description)],
    expected: initial.slice(0, startOfPlace) + description + place + '.',
    finalStart: startOfPlace + description.length,
    finalLength: 0,
  };
}

function changeLocation({ initial, subject, verb, prep, setting }) {
  const prefix = `${subject} ${verb} `;
  const replacement = pick(['beside', 'beyond', 'outside']);
  return {
    id: 'change-location',
    initial,
    start: prefix.length + prep.length,
    length: 0,
    actions: [...press('Left', prep.length, true), type(replacement)],
    expected: `${prefix}${replacement} ${setting}`,
    finalStart: prefix.length + replacement.length,
    finalLength: 0,
  };
}

function removeColor({ initial, color, animal, verb, prep, setting }) {
  return {
    id: 'remove-color',
    initial,
    start: 'The '.length,
    length: color.length,
    actions: press('Backspace', 2),
    expected: `The ${animal} ${verb} ${prep} ${setting}`,
    finalStart: 'The'.length,
    finalLength: 0,
  };
}

function addAdverb({ initial, subject, verb, prep, setting }) {
  const adverb = pick(['quietly', 'briefly', 'silently', 'often']);
  return {
    id: 'add-adverb',
    initial,
    start: subject.length + 1,
    length: verb.length,
    actions: [...press('Left'), type(adverb + ' ')],
    expected: `${subject} ${adverb} ${verb} ${prep} ${setting}`,
    finalStart: subject.length + adverb.length + 2,
    finalLength: 0,
  };
}

function highlightNewColor({ initial, color, animal, verb, prep, setting }) {
  const replacement = pick(['red', 'tan', 'blue']);
  return {
    id: 'highlight-new-color',
    initial,
    start: 'The '.length,
    length: color.length,
    actions: [type(replacement), ...press('Left', replacement.length, true)],
    expected: `The ${replacement} ${animal} ${verb} ${prep} ${setting}`,
    finalStart: 'The '.length,
    finalLength: replacement.length,
  };
}

function changeAnimalAndVerb({ initial, color, animal, verb, prep, setting }) {
  const otherAnimal = pick(['deer', 'wolf', 'squirrel', 'bear']);
  const otherVerb = pick(['rested', 'wandered', 'paused', 'slept']);
  const updated = `The ${color} ${otherAnimal} ${otherVerb}`;
  return {
    id: 'change-animal-and-verb',
    initial,
    start: `The ${color} `.length,
    length: animal.length + 1,
    actions: [type(otherAnimal + ' '), ...press('Right', verb.length, true), type(otherVerb)],
    expected: `${updated} ${prep} ${setting}`,
    finalStart: updated.length,
    finalLength: 0,
  };
}

export function draw() {
  return [
    insertDescription,
    changeLocation,
    removeColor,
    addAdverb,
    highlightNewColor,
    changeAnimalAndVerb,
  ].map((makeCase) => makeCase(sentence()));
}
