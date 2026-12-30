#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createRuntime } from './runtime.js';
import { runMcpServer } from './mcp.js';

async function version(): Promise<string> {
  try {
    const parsed = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

const runtime = await createRuntime();
try {
  await runMcpServer(runtime.service, await version());
} finally {
  await runtime.service.close().catch(() => undefined);
}
