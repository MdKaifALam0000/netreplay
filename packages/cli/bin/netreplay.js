#!/usr/bin/env node

/**
 * NetReplay CLI Executable Binary
 */

import { runCli } from '../dist/index.js';

runCli(process.argv.slice(2))
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
