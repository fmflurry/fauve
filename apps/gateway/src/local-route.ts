export function parseInLocal(content: string): { rest: string } | null {
  if (content === 'in local') {
    return { rest: '' };
  }
  if (!content.startsWith('in local ')) {
    return null;
  }
  return { rest: content.slice('in local '.length).trim() };
}
