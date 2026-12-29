import { standIn, type Spot } from '@/modules/bots/presentation/golem-stage/stage-frame';

export type Act = 'waiting' | 'rubble' | 'agents' | 'forge' | 'waking' | 'home';

/** What is beside the golem at home: nothing, its conversation, what it has in hand, or a place. */
export type Side = 'none' | 'talk' | 'work' | 'place';

/** The part of the page that the words leave to the golem, in shares of its width and height. */
export type Room = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

export function golemSpot(at: {
  readonly act: Act;
  readonly side: Side;
  readonly phone: boolean;
  /** The owner works on the face of the golem. */
  readonly near?: boolean;
  /** It holds a telephone beside its head, and the sound around it needs room too. */
  readonly call?: boolean;
  /** Leave space for the moving hands and props beside a channel. */
  readonly channel?: boolean;
  readonly room: Room | null;
}): Spot {
  const { phone, room } = at;
  switch (at.act) {
    case 'rubble':
    case 'waiting':
    case 'waking':
      return phone
        ? { x: 0.5, y: 0.34, tall: 0.46, wide: 0.95 }
        : { x: 0.5, y: 0.36, tall: 0.54, wide: 0.8 };
    case 'agents':
      if (phone) return { x: 0.5, y: 0.105, tall: 0.19, wide: 0.7 };
      return { x: 0.28, y: 0.5, tall: 0.72, wide: 0.5 };
    case 'forge': {
      const wide = room?.right ?? (phone ? 1 : 0.54);
      const tall = room?.bottom ?? (phone ? 0.2 : 1);
      const scale = at.near ? 1 : 0.92;
      return {
        x: wide / 2,
        y: tall / 2,
        tall: Math.min(tall, 0.78) * scale,
        wide: wide * scale,
      };
    }
    case 'home':
      break;
  }
  const top = phone ? 0.09 : 0.095;
  switch (at.side) {
    case 'talk':
      return phone
        ? { x: 0.5, y: 0.078, tall: 0.106, wide: 0.6 }
        : { x: 0.225, y: 0.45, tall: 0.56, wide: 0.37 };
    case 'work':
    case 'place': {
      const { left, right, bottom, top: from } = room ?? besideRoom[phone ? 'phone' : 'desktop'];
      const x = (left + right) / 2;
      return phone
        ? { x, y: (from + bottom) / 2, tall: (bottom - from) * 0.92, wide: (right - left) * 0.84 }
        : standIn(
            { from: Math.max(top, from), to: bottom, x },
            { tall: 0.5, wide: (right - left) * (at.channel ? 0.84 : 1) },
          );
    }
    case 'none':
      return standIn(
        {
          from: Math.max(top, room?.top ?? 0),
          to: room?.bottom ?? 0.68,
          x: phone && at.call === true ? 0.46 : 0.5,
        },
        phone ? { tall: 0.46, wide: at.call === true ? 0.8 : 0.94 } : { tall: 0.54, wide: 0.6 },
      );
  }
}

/** Until the page is measured. */
const besideRoom: Readonly<Record<'phone' | 'desktop', Room>> = {
  phone: { left: 0.02, right: 0.26, top: 0.07, bottom: 0.19 },
  desktop: { left: 0.01, right: 0.25, top: 0.08, bottom: 0.55 },
};
