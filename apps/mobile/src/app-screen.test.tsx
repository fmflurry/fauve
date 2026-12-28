import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => [initial, () => undefined],
    useEffect: () => undefined,
  };
});

vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  FlatList: 'FlatList',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: <T,>(styles: T): T => styles },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
}));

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
type Node = { type: string; props: Props; depth: number };

function flatten(node: ReactNode, depth = 0): Node[] {
  if (Array.isArray(node)) {
    return node.flatMap((child: ReactNode) => flatten(child, depth));
  }
  if (!isValidElement(node)) {
    return [];
  }
  const element = node as ReactElement<Props>;
  if (typeof element.type === 'function') {
    return flatten((element.type as (props: Props) => ReactNode)(element.props), depth);
  }
  if (typeof element.type !== 'string') {
    return flatten(element.props.children, depth);
  }
  return [
    { type: element.type, props: element.props, depth },
    ...flatten(element.props.children, depth + 1),
  ];
}

function text(node: Node): string {
  const children = node.props.children;
  return typeof children === 'string' ? children : '';
}

describe('the phone screen', () => {
  it('scrolls as a whole, so the approval buttons can always be reached', async () => {
    const { default: App } = await import('../App');
    const nodes = flatten(App());
    const root = nodes[0];
    expect(root?.type).toBe('ScrollView');
    expect(root?.depth).toBe(0);
    const labels = nodes.filter((node) => node.type === 'Text').map(text);
    for (const label of ['Approve once', 'Deny', 'Always allow', 'Claim local commands']) {
      expect(labels).toContain(label);
    }
    const content = root?.props['contentContainerStyle'] as { paddingBottom?: number };
    expect(content.paddingBottom ?? 0).toBeGreaterThanOrEqual(34);
    expect(nodes.some((node) => node.type === 'FlatList')).toBe(false);
  });
});
