#!/usr/bin/env node
import { runCli } from './run-cli.js';

try {
  const code = await runCli(process.argv.slice(2), {
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
  });
  process.exitCode = code;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`校验器内部错误：${message}\n`);
  process.exitCode = 2;
}
