import { chromium } from 'patchright';

export interface BrandVersion {
  readonly brand: string;
  readonly version: string;
}

export interface ClientHints {
  readonly platform: string;
  readonly platformVersion: string;
  readonly architecture: string;
  readonly model: string;
  readonly mobile: boolean;
  readonly bitness: string;
  readonly wow64: boolean;
  readonly fullVersion: string;
  readonly brands: readonly BrandVersion[];
  readonly fullVersionList: readonly BrandVersion[];
}

export interface HeadlessIdentity {
  readonly userAgent: string;
  readonly hints: ClientHints;
}

export interface BrowserIdentity extends HeadlessIdentity {
  readonly channel: string;
}

export const headlessShellChannel = 'chromium-headless-shell';

export const browserChannels: readonly string[] = ['chrome', 'chromium', headlessShellChannel];

export function plainUserAgent(userAgent: string): string {
  return userAgent.replace(/HeadlessChrome\/(\d+)[\d.]*/, 'Chrome/$1.0.0.0');
}

export function plainHints(hints: ClientHints): ClientHints {
  const plain = (list: readonly BrandVersion[]): BrandVersion[] =>
    list.map((entry) =>
      entry.brand === 'HeadlessChrome' ? { brand: 'Google Chrome', version: entry.version } : entry,
    );
  return { ...hints, brands: plain(hints.brands), fullVersionList: plain(hints.fullVersionList) };
}

export async function pickBrowser(
  channels: readonly string[],
  readIdentity: (channel: string) => Promise<HeadlessIdentity> = headlessIdentity,
): Promise<BrowserIdentity> {
  let failure: unknown = new Error('no browser to start');
  for (const channel of channels) {
    try {
      const { userAgent, hints } = await readIdentity(channel);
      return { channel, userAgent: plainUserAgent(userAgent), hints: plainHints(hints) };
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

const hintNames = [
  'architecture',
  'bitness',
  'fullVersionList',
  'model',
  'platformVersion',
  'uaFullVersion',
  'wow64',
] as const;

async function headlessIdentity(channel: string): Promise<HeadlessIdentity> {
  const browser = await chromium.launch({
    channel,
    headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-component-update'],
  });
  try {
    const session = await browser.newBrowserCDPSession();
    const { userAgent } = await session.send('Browser.getVersion');
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto('https://identity.invalid/');
    const hints = await page.evaluate<RawHints>(
      `navigator.userAgentData.getHighEntropyValues(${JSON.stringify(hintNames)})`,
    );
    return { userAgent, hints: readHints(hints) };
  } finally {
    await browser.close();
  }
}

type RawHints = Omit<ClientHints, 'fullVersion'> & { readonly uaFullVersion?: string };

function readHints(raw: RawHints): ClientHints {
  const list = (entries: readonly BrandVersion[]): BrandVersion[] =>
    entries.map((entry) => ({ brand: String(entry.brand), version: String(entry.version) }));
  return {
    platform: String(raw.platform),
    platformVersion: String(raw.platformVersion),
    architecture: String(raw.architecture),
    model: String(raw.model),
    mobile: raw.mobile === true,
    bitness: String(raw.bitness),
    wow64: raw.wow64 === true,
    fullVersion: String(raw.uaFullVersion ?? ''),
    brands: list(raw.brands),
    fullVersionList: list(raw.fullVersionList),
  };
}
