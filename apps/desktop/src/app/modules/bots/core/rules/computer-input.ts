import {
  computerTypeMaxLength,
  parseComputerAction,
  type ComputerActionInput,
} from '@fauve/shared';

const namedKeys = new Map([
  ['Enter', 'Return'],
  ['Backspace', 'BackSpace'],
  ['Delete', 'Delete'],
  ['ArrowLeft', 'Left'],
  ['ArrowRight', 'Right'],
  ['ArrowUp', 'Up'],
  ['ArrowDown', 'Down'],
  ['Home', 'Home'],
  ['End', 'End'],
  ['PageUp', 'PageUp'],
  ['PageDown', 'PageDown'],
]);

// Tab moves focus out of the picture and Escape belongs to the viewer.
export function computerKey(event: KeyboardEvent): ComputerActionInput | null {
  if (event.isComposing || event.defaultPrevented) return null;
  const named = namedKeys.get(event.key);
  if (!named && [...event.key].length !== 1) return null;
  if (!named && !event.metaKey && !event.ctrlKey && !event.altKey) {
    return { kind: 'type', text: event.key };
  }
  const modifiers = [];
  if (event.metaKey) modifiers.push('cmd');
  if (event.ctrlKey) modifiers.push('ctrl');
  if (event.altKey) modifiers.push('alt');
  if (event.shiftKey) modifiers.push('shift');
  const key = named ?? (event.key === ' ' ? 'space' : event.key.toLowerCase());
  const action = parseComputerAction({ kind: 'key', key, modifiers });
  return action.success ? action.data : null;
}

// Keep consecutive typing and trackpad events together while a screenshot is in flight.
export function queueInput(queue: ComputerActionInput[], action: ComputerActionInput): boolean {
  const last = queue.at(-1);
  if (
    last?.kind === 'type' &&
    action.kind === 'type' &&
    last.text.length + action.text.length <= computerTypeMaxLength
  ) {
    last.text += action.text;
  } else if (
    last?.kind === 'scroll' &&
    action.kind === 'scroll' &&
    last.x === action.x &&
    last.y === action.y
  ) {
    last.dx = Math.max(-50, Math.min(50, last.dx + action.dx));
    last.dy = Math.max(-50, Math.min(50, last.dy + action.dy));
    if (!last.dx && !last.dy) queue.pop();
  } else {
    if (queue.length >= 16) return false;
    queue.push(action);
  }
  return true;
}
