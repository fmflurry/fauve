import { startBackground } from './background-core';
import { firefoxAdapter, firefoxApi } from './core/browser-adapter';
import { runGolemCommand } from './golem-executor';
import { holdTabs, installTabExecutor, runTabCommand, runTabOrder } from './tab-executor-firefox';

startBackground(
  firefoxAdapter(firefoxApi()),
  { installTabExecutor, holdTabs, runTabCommand, runTabOrder },
  runGolemCommand,
);
