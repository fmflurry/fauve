import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const parser = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    image: ({ text }) => escape(text),
    html: ({ text }) => escape(text),
  },
});

const purifier = DOMPurify();
purifier.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});
const purify = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: [
    'img',
    'picture',
    'video',
    'audio',
    'source',
    'track',
    'embed',
    'object',
    'iframe',
    'style',
    'form',
  ],
  FORBID_ATTR: ['class', 'style', 'srcset', 'background', 'poster'],
};

export function renderMarkdown(text: string): string {
  return purifier.sanitize(parser.parse(text, { async: false }).trim(), purify);
}
