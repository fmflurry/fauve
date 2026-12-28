import { describe, expect, it } from 'vitest';
import {
  constellation,
  fitView,
  panView,
  starRadius,
  zoomView,
  type ConstellationNode,
  type GolemInfo,
  type ProjectStar,
} from '@/modules/bots/core/rules/constellation';

const projects: ProjectStar[] = [
  { id: 'shop', name: 'Shop', color: '#d97757', active: 4, golemIds: ['ada', 'bob'] },
  { id: 'blog', name: 'Blog', color: '#4f8fd6', active: 1, golemIds: ['bob', 'cyd'] },
  { id: 'crm', name: 'CRM', color: '#3fa37a', active: 7, golemIds: ['dan', 'eve'] },
];
const golems: GolemInfo[] = ['ada', 'bob', 'cyd', 'dan', 'eve'].map((id) => ({
  id,
  name: id.toUpperCase(),
}));

const at = (nodes: readonly ConstellationNode[], id: string): ConstellationNode => {
  const node = nodes.find((entry) => entry.id === id);
  if (node === undefined) {
    throw new Error(`no node ${id}`);
  }
  return node;
};
const distance = (a: ConstellationNode, b: ConstellationNode): number =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe('constellation', () => {
  it('lands every node in the same place each time', () => {
    expect(constellation(projects, golems)).toEqual(constellation(projects, golems));
  });

  it('does not depend on the order the projects and golems come in', () => {
    const shuffled = constellation([...projects].reverse(), [...golems].reverse());
    const sorted = constellation(projects, golems);
    expect(shuffled.nodes).toEqual(sorted.nodes);
    expect(shuffled.links).toEqual(sorted.links);
  });

  it('draws a star per project and a node per golem, tied to its projects', () => {
    const { nodes, links } = constellation(projects, golems);
    expect(nodes.filter((node) => node.kind === 'project')).toHaveLength(3);
    expect(nodes.filter((node) => node.kind === 'golem')).toHaveLength(5);
    expect(links).toHaveLength(6);
    expect(at(nodes, 'crm')).toMatchObject({ active: 7, color: '#3fa37a', r: starRadius(7) });
  });

  it('makes a golem shared by two projects a bridge between them', () => {
    const { nodes } = constellation(projects, golems);
    const bob = at(nodes, 'bob');
    const shop = at(nodes, 'shop');
    const blog = at(nodes, 'blog');
    expect(bob.bridge).toBe(true);
    expect(bob.degree).toBe(2);
    expect(at(nodes, 'ada').bridge).toBe(false);
    expect(distance(bob, shop)).toBeLessThan(distance(shop, blog));
    expect(distance(bob, blog)).toBeLessThan(distance(shop, blog));
  });

  it('keeps every two nodes apart', () => {
    const { nodes } = constellation(projects, golems);
    for (const [index, a] of nodes.entries()) {
      for (const b of nodes.slice(index + 1)) {
        expect(distance(a, b)).toBeGreaterThanOrEqual(a.r + b.r);
      }
    }
  });

  it('skips a golem it does not know, and draws nothing with no project', () => {
    const { nodes } = constellation(
      [{ id: 'p', name: 'P', color: '#000000', active: 0, golemIds: ['ghost', 'ada', 'ada'] }],
      golems,
    );
    expect(nodes.map((node) => node.id)).toEqual(['p', 'ada']);
    expect(constellation([], golems)).toEqual({ nodes: [], links: [] });
  });

  it('places a lone project at the middle', () => {
    const { nodes } = constellation(
      [{ id: 'p', name: 'P', color: '#000000', active: 0, golemIds: [] }],
      [],
    );
    expect(nodes).toEqual([expect.objectContaining({ id: 'p', x: 0, y: 0 })]);
  });
});

describe('the view of the constellation', () => {
  it('fits every node with its label', () => {
    const { nodes } = constellation(projects, golems);
    const box = fitView(nodes);
    for (const node of nodes) {
      expect(node.x - node.r).toBeGreaterThanOrEqual(box.x);
      expect(node.x + node.r).toBeLessThanOrEqual(box.x + box.width);
      expect(node.y - node.r).toBeGreaterThanOrEqual(box.y);
      expect(node.y + node.r + 30).toBeLessThanOrEqual(box.y + box.height);
    }
    expect(fitView([])).toEqual({ x: -200, y: -150, width: 400, height: 300 });
  });

  it('zooms around the point under the pointer, within bounds', () => {
    const fitted = { x: 0, y: 0, width: 400, height: 300 };
    const closer = zoomView(fitted, 2, { x: 100, y: 100 }, fitted);
    expect(closer).toEqual({ x: 50, y: 50, width: 200, height: 150 });
    expect((100 - closer.x) / closer.width).toBe((100 - fitted.x) / fitted.width);
    expect(zoomView(fitted, 100, { x: 0, y: 0 }, fitted).width).toBe(100);
    expect(zoomView(fitted, 0.001, { x: 0, y: 0 }, fitted).width).toBe(1600);
  });

  it('pans by screen pixels at the zoom it is at', () => {
    expect(panView({ x: 0, y: 0, width: 400, height: 300 }, 100, -50, 800)).toEqual({
      x: -50,
      y: 25,
      width: 400,
      height: 300,
    });
  });
});
