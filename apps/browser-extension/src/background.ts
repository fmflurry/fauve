import { startBackground } from './background-core';
import { chromeAdapter, chromeApi } from './core/browser-adapter';
import { runGolemCommand } from './golem-executor';
import { holdTabs, installTabExecutor, runTabCommand, runTabOrder } from './tab-executor';

startBackground(
  chromeAdapter(chromeApi()),
  { installTabExecutor, holdTabs, runTabCommand, runTabOrder },
  runGolemCommand,
);
