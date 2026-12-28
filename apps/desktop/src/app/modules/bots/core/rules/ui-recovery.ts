import {
  parseUiSpec,
  uiDepthMax,
  uiSourceMaxLength,
  type MessageSegment,
  type UiSpec,
} from '@fauve/shared';

type Answer = { readonly spec: UiSpec; readonly partial: boolean };

export function interfaceAnswer(block: MessageSegment, draft: boolean): Answer | null {
  if (block.kind === 'ui' && block.spec !== null) {
    return { spec: block.spec, partial: false };
  }
  if (draft) {
    return null;
  }
  if (block.kind === 'ui') {
    return partialTable(block.source);
  }
  if (block.kind !== 'pending' || block.block !== 'ui') {
    return null;
  }
  const body = block.text.slice(block.text.indexOf('\n') + 1);
  const source = body.trimEnd().replace(/(?<=[}\]])\s*(?:`{3,}|~{3,})$/, '');
  const spec = parseUiSpec(source);
  return spec ? { spec, partial: false } : partialTable(source);
}

// A cut-off reply can still contain complete rows. Close only the containers
// around the last whole row and never restore controls from a partial document.
function partialTable(source: string): Answer | null {
  if (source.length > uiSourceMaxLength) {
    return null;
  }
  const stack: string[] = [];
  let end = 0;
  let suffix = '';
  let quoted = false;
  let rowsDepth = -1;
  let tableDepth = -1;
  let keyStart = -1;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted && char === '\\') {
      i++;
    } else if (char === '"') {
      quoted = !quoted;
      if (quoted) {
        keyStart = i;
      }
    } else if (!quoted && (char === '{' || char === '[')) {
      if (stack.length >= 2 * uiDepthMax) {
        break;
      }
      if (char === '[' && rowsDepth === -1 && /^"rows"\s*:\s*$/.test(source.slice(keyStart, i))) {
        rowsDepth = stack.length + 1;
      }
      stack.push(char === '{' ? '}' : ']');
    } else if (!quoted && (char === '}' || char === ']')) {
      if (stack.pop() !== char) {
        break;
      }
      if (stack.length === rowsDepth || stack.length === tableDepth) {
        end = i + 1;
        suffix = stack.slice().reverse().join('');
      }
      if (stack.length < rowsDepth) {
        tableDepth = rowsDepth - 2;
        rowsDepth = -1;
      } else if (stack.length === tableDepth) {
        tableDepth = -1;
      }
    }
  }
  if (!end) {
    return null;
  }
  const spec = parseUiSpec(source.slice(0, end) + suffix);
  const nodes = spec?.nodes.filter(
    (node) =>
      node.type === 'table' && Array.isArray(node.props['rows']) && node.props['rows'].length > 0,
  );
  return spec && nodes?.length ? { spec: { ...spec, nodes }, partial: true } : null;
}
