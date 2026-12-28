import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { felineAppearance, mascotAppearance, mascotBodies } from '@fauve/shared';
import { GolemAvatar } from './golem-avatar';

vi.mock('react-native', () => ({ Image: 'Image' }));

it('uses the companion portrait on a phone', () => {
  const appearance = felineAppearance('fat-chaton');
  const [item] = flatten(GolemAvatar({ botId: 'cat', appearance }));
  expect(item?.type).toBe('Image');
  expect(item?.props.source).toBeTruthy();
});

it('draws the customized coat and paws on a phone', () => {
  const appearance = {
    ...felineAppearance('fat-chaton'),
    color: '#aaccee',
    traits: { accent: '#11bb33', ears: 'tufted' as const },
  };
  const layers = flatten(GolemAvatar({ botId: 'custom', appearance }));
  expect(layers[0]?.props.testID).toBe('feline-custom');
  expect(layers.map((layer) => layer.props.fill)).toEqual(
    expect.arrayContaining(['#aaccee', '#11bb33']),
  );
});

vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Circle: 'Circle',
  Ellipse: 'Ellipse',
  G: 'G',
  Path: 'Path',
  Polygon: 'Polygon',
  Rect: 'Rect',
}));

type Props = Record<string, unknown> & { children?: ReactNode };
type Node = { type: string; props: Props };

function flatten(node: ReactNode): Node[] {
  if (Array.isArray(node)) {
    return node.flatMap(flatten);
  }
  if (!isValidElement(node)) {
    return [];
  }
  const element = node as ReactElement<Props>;
  if (typeof element.type === 'function') {
    return flatten((element.type as (props: Props) => ReactNode)(element.props));
  }
  return [{ type: String(element.type), props: element.props }, ...flatten(element.props.children)];
}

function draw(botId: string, appearance: Parameters<typeof GolemAvatar>[0]['appearance']) {
  const nodes = flatten(GolemAvatar({ botId, appearance }));
  const byTestId = (id: string) => nodes.find((node) => node.props['testID'] === id)?.props;
  return {
    nodes,
    body: byTestId('golem-body'),
    moss: byTestId('golem-moss'),
    eyes: byTestId('golem-eyes'),
  };
}

const nimbus = '6f1c1e3a-7b2d-4c8e-9a10-11b2c3d4e5f6';

describe('GolemAvatar', () => {
  it('draws the look derived from the bot id when nothing is saved', () => {
    const look = mascotAppearance(nimbus);
    const { body, moss, eyes } = draw(nimbus, null);
    expect(body).toMatchObject({ points: mascotBodies[look.shape].path, fill: look.color });
    expect(moss).toMatchObject({ fill: look.moss });
    expect(eyes).toMatchObject({ stroke: look.eyes });
  });

  it('draws the saved look with its shape, colors, and sprout', () => {
    const saved = {
      shape: 'chunky',
      color: '#123456',
      moss: '#abcdef',
      eyes: '#5ee0c8',
      sprout: 'crystal',
    } as const;
    const { nodes, body, moss, eyes } = draw(nimbus, saved);
    expect(body).toMatchObject({ points: mascotBodies.chunky.path, fill: '#123456' });
    expect(moss).toMatchObject({ fill: '#abcdef', transform: 'translate(0 2)' });
    expect(eyes).toMatchObject({ stroke: '#5ee0c8' });
    const crystals = nodes.filter(
      (node) => node.type === 'Polygon' && node.props['fill'] === '#5ee0c8',
    );
    expect(crystals).toHaveLength(2);
  });
});
