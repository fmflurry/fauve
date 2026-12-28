import path from 'node:path';
import { createBrowserDriver, createMemoryBrowserLauncher } from './browser-driver.js';
import { createMemoryComputerDriver } from './computer.js';
import { createOsComputerDriver, runProcess } from './computer-os.js';
import { runDeviceNodeOnce } from './device-node.js';
import { createNodePoll } from './node-poll.js';
import { launchChromiumPage } from './playwright-page.js';

const baseUrl = process.env.FAUVE_GATEWAY_URL ?? 'http://127.0.0.1:4937';
const token = process.env.FAUVE_DEVICE_TOKEN ?? '';
const deviceId = process.env.FAUVE_DEVICE_ID ?? '';
const root = process.env.FAUVE_NODE_ROOT ?? './data/node';

if (token.length === 0 || deviceId.length === 0) {
  process.stderr.write('FAUVE_DEVICE_TOKEN and FAUVE_DEVICE_ID are required\n');
  process.exitCode = 1;
} else {
  const computer = computerDriver();
  const browser = createBrowserDriver(
    path.join(root, 'profiles'),
    process.env.FAUVE_BROWSER_DRIVER === 'playwright'
      ? launchChromiumPage
      : createMemoryBrowserLauncher(),
  );
  if (computer === null) {
    process.stderr.write('Computer use supports macOS and Linux\n');
    process.exitCode = 1;
  } else if (process.env.FAUVE_NODE_ONCE === '1') {
    const ran = await runDeviceNodeOnce({ baseUrl, token, deviceId, root, computer, browser });
    process.stdout.write(`node ran ${ran}\n`);
  } else {
    const poll = createNodePoll(() =>
      runDeviceNodeOnce({ baseUrl, token, deviceId, root, computer, browser }),
    );
    process.once('SIGTERM', () => {
      poll.stop();
    });
  }
}

function computerDriver() {
  if (process.env.FAUVE_COMPUTER_DRIVER !== 'os') {
    return createMemoryComputerDriver();
  }
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return null;
  }
  return createOsComputerDriver(process.platform, runProcess);
}
