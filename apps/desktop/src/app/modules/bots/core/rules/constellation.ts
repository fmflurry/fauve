import { translate } from '@/core/i18n';
import { textHash } from '@fauve/shared';

export type ProjectStar = {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly active: number;
  readonly golemIds: readonly string[];
};

export type GolemInfo = { readonly id: string; readonly name: string };

export type ConstellationNode = {
  readonly kind: 'project' | 'golem';
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly color: string | null;
  readonly active: number;
  readonly degree: number;
  readonly bridge: boolean;
};

export type ConstellationLink = {
  readonly projectId: string;
  readonly golemId: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: string;
};

export type Constellation = {
  readonly nodes: readonly ConstellationNode[];
  readonly links: readonly ConstellationLink[];
};

export type ViewBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const golemRadius = 13;
const iterations = 320;
const gap = 10;

export function starRadius(active: number): number {
  return 24 + Math.min(Math.max(active, 0), 12) * 1.5;
}

type Body = {
  kind: 'project' | 'golem';
  id: string;
  label: string;
  color: string | null;
  active: number;
  r: number;
  x: number;
  y: number;
  degree: number;
};

const byId = <T extends { readonly id: string }>(a: T, b: T): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function constellation(
  projects: readonly ProjectStar[],
  golems: readonly GolemInfo[],
): Constellation {
  const stars = [...projects].sort(byId);
  const known = new Map(golems.map((golem) => [golem.id, golem]));
  const pairs: { project: number; golem: string }[] = [];
  stars.forEach((star, index) => {
    for (const golemId of new Set(star.golemIds)) {
      if (known.has(golemId)) {
        pairs.push({ project: index, golem: golemId });
      }
    }
  });
  const golemIds = [...new Set(pairs.map((pair) => pair.golem))].sort();
  if (stars.length === 0) {
    return { nodes: [], links: [] };
  }

  const ring = stars.length === 1 ? 0 : 90 + stars.length * 28;
  const bodies: Body[] = stars.map((star, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / stars.length;
    return {
      kind: 'project',
      id: star.id,
      label: star.name,
      color: star.color,
      active: star.active,
      r: starRadius(star.active),
      x: ring * Math.cos(angle),
      y: ring * Math.sin(angle),
      degree: pairs.filter((pair) => pair.project === index).length,
    };
  });
  const golemIndex = new Map<string, number>();
  for (const golemId of golemIds) {
    const homes = pairs
      .filter((pair) => pair.golem === golemId)
      .map((pair) => bodies[pair.project]);
    const cx = homes.reduce((sum, home) => sum + (home?.x ?? 0), 0) / homes.length;
    const cy = homes.reduce((sum, home) => sum + (home?.y ?? 0), 0) / homes.length;
    const angle = ((textHash(golemId) % 360) * Math.PI) / 180;
    const spread = homes.length === 1 ? 80 : 18;
    golemIndex.set(golemId, bodies.length);
    bodies.push({
      kind: 'golem',
      id: golemId,
      label: known.get(golemId)?.name ?? translate('Agent'),
      color: null,
      active: 0,
      r: golemRadius,
      x: cx + spread * Math.cos(angle),
      y: cy + spread * Math.sin(angle),
      degree: homes.length,
    });
  }
  const springs = pairs.map((pair) => ({
    a: pair.project,
    b: golemIndex.get(pair.golem) ?? 0,
  }));

  simulate(bodies, springs);
  separate(bodies);

  const round = (value: number): number => Math.round(value * 10) / 10 + 0;
  const nodes: ConstellationNode[] = bodies.map((body) => ({
    kind: body.kind,
    id: body.id,
    label: body.label,
    x: round(body.x),
    y: round(body.y),
    r: body.r,
    color: body.color,
    active: body.active,
    degree: body.degree,
    bridge: body.kind === 'golem' && body.degree > 1,
  }));
  const links: ConstellationLink[] = springs.map(({ a, b }) => {
    const star = nodes[a];
    const golem = nodes[b];
    return {
      projectId: star?.id ?? '',
      golemId: golem?.id ?? '',
      x1: star?.x ?? 0,
      y1: star?.y ?? 0,
      x2: golem?.x ?? 0,
      y2: golem?.y ?? 0,
      color: star?.color ?? '#888888',
    };
  });
  return { nodes, links };
}

function simulate(bodies: Body[], springs: readonly { a: number; b: number }[]): void {
  const count = bodies.length;
  for (let step = 0; step < iterations; step += 1) {
    const heat = 1 - step / iterations;
    const limit = 1 + 28 * heat;
    const fx = new Array<number>(count).fill(0);
    const fy = new Array<number>(count).fill(0);
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = bodies[i];
        const b = bodies[j];
        if (a === undefined || b === undefined) {
          continue;
        }
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        if (Math.abs(dx) + Math.abs(dy) < 0.01) {
          dx = 0.5 + i * 0.01;
          dy = 0.5 - j * 0.01;
        }
        const distance2 = Math.max(dx * dx + dy * dy, 1);
        const distance = Math.sqrt(distance2);
        const push = (2200 * (a.r + b.r)) / distance2;
        fx[i] = (fx[i] ?? 0) + (dx / distance) * push;
        fy[i] = (fy[i] ?? 0) + (dy / distance) * push;
        fx[j] = (fx[j] ?? 0) - (dx / distance) * push;
        fy[j] = (fy[j] ?? 0) - (dy / distance) * push;
      }
    }
    for (const { a, b } of springs) {
      const star = bodies[a];
      const golem = bodies[b];
      if (star === undefined || golem === undefined) {
        continue;
      }
      const dx = golem.x - star.x;
      const dy = golem.y - star.y;
      const distance = Math.max(Math.sqrt(dx * dx + dy * dy), 0.01);
      const rest = star.r + golem.r + 46;
      const pull = (distance - rest) * 0.12;
      fx[b] = (fx[b] ?? 0) - (dx / distance) * pull;
      fy[b] = (fy[b] ?? 0) - (dy / distance) * pull;
      fx[a] = (fx[a] ?? 0) + (dx / distance) * pull * 0.25;
      fy[a] = (fy[a] ?? 0) + (dy / distance) * pull * 0.25;
    }
    for (let i = 0; i < count; i += 1) {
      const body = bodies[i];
      if (body === undefined) {
        continue;
      }
      const x = (fx[i] ?? 0) - body.x * 0.012;
      const y = (fy[i] ?? 0) - body.y * 0.012;
      const length = Math.sqrt(x * x + y * y);
      if (length > 0) {
        const scale = Math.min(length, limit) / length;
        body.x += x * scale;
        body.y += y * scale;
      }
    }
  }
}

function separate(bodies: Body[]): void {
  for (let pass = 0; pass < 60; pass += 1) {
    let moved = false;
    for (let i = 0; i < bodies.length; i += 1) {
      for (let j = i + 1; j < bodies.length; j += 1) {
        const a = bodies[i];
        const b = bodies[j];
        if (a === undefined || b === undefined) {
          continue;
        }
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        const need = a.r + b.r + gap;
        if (distance < need) {
          const ux = distance < 0.01 ? 1 : dx / distance;
          const uy = distance < 0.01 ? 0 : dy / distance;
          const half = (need - distance) / 2 + 0.05;
          a.x -= ux * half;
          a.y -= uy * half;
          b.x += ux * half;
          b.y += uy * half;
          moved = true;
        }
      }
    }
    if (!moved) {
      return;
    }
  }
}

export function fitView(nodes: readonly ConstellationNode[], margin = 48): ViewBox {
  if (nodes.length === 0) {
    return { x: -200, y: -150, width: 400, height: 300 };
  }
  const left = Math.min(...nodes.map((node) => node.x - node.r)) - margin;
  const right = Math.max(...nodes.map((node) => node.x + node.r)) + margin;
  const top = Math.min(...nodes.map((node) => node.y - node.r)) - margin;
  const bottom = Math.max(...nodes.map((node) => node.y + node.r + 30)) + margin;
  const width = Math.max(right - left, 320);
  const height = Math.max(bottom - top, 240);
  return {
    x: (left + right) / 2 - width / 2,
    y: (top + bottom) / 2 - height / 2,
    width,
    height,
  };
}

export function zoomView(
  view: ViewBox,
  factor: number,
  at: { readonly x: number; readonly y: number },
  fitted: ViewBox,
): ViewBox {
  const width = clamp(view.width / factor, fitted.width / 4, fitted.width * 4);
  const scale = width / view.width;
  const height = view.height * scale;
  return {
    x: at.x - (at.x - view.x) * scale,
    y: at.y - (at.y - view.y) * scale,
    width,
    height,
  };
}

export function panView(view: ViewBox, dx: number, dy: number, pixelWidth: number): ViewBox {
  const scale = view.width / Math.max(pixelWidth, 1);
  return { ...view, x: view.x - dx * scale, y: view.y - dy * scale };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
