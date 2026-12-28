import type { Place } from '@fauve/shared';

const messagesRemembered = 300;

/**
 * What the owner had open next to the companion when they wrote, and the way for the companion to
 * open something there. It lives in memory: after a restart, a message says nothing about it.
 */
export type Stage = {
  /** The place open when this message was written: the owner may be elsewhere when its turn runs. */
  look(messageId: string, place: Place | null): void;
  seen(messageId: string): Place | null;
  /** False when no client of this device can open a place now. */
  show(deviceId: string, botId: string, place: Place): boolean;
  onShow(deviceId: string, open: (botId: string, place: Place) => void): () => void;
};

export function createStage(): Stage {
  const places = new Map<string, Place>();
  const screens = new Map<string, Set<(botId: string, place: Place) => void>>();
  return {
    look(messageId, place) {
      if (place === null) {
        return;
      }
      places.set(messageId, place);
      for (const oldest of places.keys()) {
        if (places.size <= messagesRemembered) {
          break;
        }
        places.delete(oldest);
      }
    },
    seen: (messageId) => places.get(messageId) ?? null,
    show(deviceId, botId, place) {
      const open = screens.get(deviceId);
      if (open === undefined) {
        return false;
      }
      for (const screen of open) {
        screen(botId, place);
      }
      return true;
    },
    onShow(deviceId, open) {
      const known = screens.get(deviceId) ?? new Set();
      known.add(open);
      screens.set(deviceId, known);
      return () => {
        known.delete(open);
        if (known.size === 0 && screens.get(deviceId) === known) {
          screens.delete(deviceId);
        }
      };
    },
  };
}
