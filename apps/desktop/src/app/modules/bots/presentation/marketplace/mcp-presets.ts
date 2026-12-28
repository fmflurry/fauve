import { translate } from '@/core/i18n';
export const mcpPresets = [
  {
    name: 'github',
    title: 'GitHub',
    url: 'https://api.githubcopilot.com/mcp/',
    get needs() {
      return translate('Sign in with GitHub and authorize repository access.');
    },
  },
  {
    name: 'notion',
    title: 'Notion',
    url: 'https://mcp.notion.com/mcp',
    get needs() {
      return translate('Sign in with Notion and select the pages to share.');
    },
  },
] as const;
