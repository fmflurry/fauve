import { translate } from '@/core/i18n';
import type { ComputerAction, ComputerRegistration, ComputerView } from '@fauve/shared';
import type { ComputerShellStatus } from '@/modules/bots/core/ports/computers.port';

export function computerRegistration(
  status: ComputerShellStatus,
  enabled: boolean,
): ComputerRegistration {
  const name = status.name
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .trim()
    .slice(0, 60);
  return {
    name: name.length > 0 ? name : translate('This computer'),
    platform: status.platform,
    supported: status.supported,
    enabled,
    permissions: { screenRecording: status.screenRecording, accessibility: status.accessibility },
    screen: status.screen,
  };
}

export function actionSentence(action: ComputerAction): string {
  switch (action.kind) {
    case 'screenshot':
      return 'Took a screenshot.';
    case 'click':
      return `${action.double ? 'Double-clicked' : action.button === 'right' ? 'Right-clicked' : 'Clicked'} at ${action.x},${action.y}.`;
    case 'move':
      return `Moved the pointer to ${action.x},${action.y}.`;
    case 'type':
      return `Typed ${action.text.length} characters.`;
    case 'key':
      return `Pressed ${[...action.modifiers, action.key].join('+')}.`;
    case 'scroll':
      return `Scrolled at ${action.x},${action.y}.`;
    case 'release':
      return 'Released.';
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

export function screenshotPoint(
  offsetX: number,
  offsetY: number,
  shown: { readonly width: number; readonly height: number },
  natural: { readonly width: number; readonly height: number },
): { x: number; y: number } | null {
  if (shown.width <= 0 || shown.height <= 0 || natural.width <= 0 || natural.height <= 0) {
    return null;
  }
  const clamp = (value: number, max: number): number =>
    Math.min(Math.max(Math.round(value), 0), max - 1);
  return {
    x: clamp((offsetX / shown.width) * natural.width, natural.width),
    y: clamp((offsetY / shown.height) * natural.height, natural.height),
  };
}

export function computerState(computer: ComputerView): string {
  if (!computer.supported) {
    return translate('Cannot be controlled: computer use needs Fauve on macOS');
  }
  if (!computer.enabled) {
    return translate('Computer use is turned off on it');
  }
  if (!computer.online) {
    return translate('Offline');
  }
  const needs = [
    computer.permissions.screenRecording ? null : 'Screen Recording',
    computer.permissions.accessibility ? null : 'Accessibility',
  ].filter((entry): entry is string => entry !== null);
  return needs.length === 0
    ? translate('Online')
    : translate('Online, needs {0} (it asks on the first action)', needs.join(' and '));
}

export function canControl(computer: ComputerView): boolean {
  return computer.supported && computer.enabled && computer.online;
}
