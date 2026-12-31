import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRuntime } from './runtime.js';
import { createGatewayServer } from './server.js';
import { createGraphAgentRuntime } from './graph-runtime.js';
import { ModelConfigService } from './model-config.js';
import { isGuideError } from './errors.js';
import type { NoteRef, XhsSort } from './types.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  readStdin?: () => Promise<string>;
}

export const HELP_TEXT = [
  'xhs-guide — lvyou 小红书个人攻略网关',
  '',
  '用法：',
  '  xhs-guide serve                              启动本机网关（供 App/HTTP 使用）',
  '  xhs-guide search <关键词> [--sort general|latest|popular] [--page 1] [--json]',
  '  xhs-guide note <链接|noteId> [--json]',
  '  xhs-guide images <链接|noteId> [--out <目录>] [--limit 20] [--json]',
  '  xhs-guide build --city <城市名|行政区代码> --note <链接|noteId> [--note ...]',
  '                   [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--title 标题] [--prefer 要求]',
  '                   [--out <目录>] [--no-images] [--json]',
  '  xhs-guide auto --city <城市名|行政区代码> --instruction "<自然语言要求>"',
  '                   [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--out <目录>] [--json]',
  '  xhs-guide session <status|set|clear|verify> [--stdin | --cookie-file <文件>]',
  '  xhs-guide draft <draftId>',
  '  xhs-guide mcp                                以 MCP stdio 启动',
  '',
  '登录态：',
  '  设置环境变量 XHS_COOKIE，或 serve 后由 App 提交，或 session set --stdin 从标准输入读取。',
  '  Cookie 永不打印；默认数据目录 ~/.lvyou/xhs-guide。',
  '模型（可选）：',
  '  XHS_LLM_BASE_URL / XHS_LLM_API_KEY / XHS_LLM_MODEL；未配置时 build 仅生成素材草稿。',
].join('\n');

interface ParsedArgs {
  positionals: string[];
  options: Map<string, string[]>;
  flags: Set<string>;
}

const BOOLEAN_FLAGS = new Set(['json', 'help', 'version', 'no-images', 'stdin']);

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const options = new Map<string, string[]>();
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const key = equals > 0 ? arg.slice(2, equals) : arg.slice(2);
    if (!key) throw new Error('选项格式不正确');
    if (BOOLEAN_FLAGS.has(key) && equals < 0) {
      flags.add(key);
      continue;
    }
    const value = equals > 0 ? arg.slice(equals + 1) : argv[index + 1];
    if (value === undefined || (equals < 0 && value.startsWith('--'))) throw new Error(`选项 --${key} 缺少值`);
    if (equals < 0) index += 1;
    options.set(key, [...(options.get(key) ?? []), value]);
  }
  return { positionals, options, flags };
}

function first(options: Map<string, string[]>, key: string): string | undefined {
  return options.get(key)?.[0];
}

function output(io: CliIo, value: unknown, json: boolean): void {
  if (json) {
    io.stdout(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }
  if (typeof value === 'string') io.stdout(`${value}\n`);
  else io.stdout(`${JSON.stringify(value, null, 2)}\n`);
}

function noteRefOf(value: string): NoteRef {
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? { url: trimmed } : { noteId: trimmed };
}

async function readVersion(): Promise<string> {
  try {
    const parsed = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

async function waitForShutdown(): Promise<void> {
  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
}

async function writeDraftOutput(
  service: Awaited<ReturnType<typeof createRuntime>>['service'],
  draftId: string,
  outOption: string | undefined,
): Promise<{ directory: string; lvpack: string }> {
  const draft = await service.getDraft(draftId);
  const outDir = path.resolve(outOption ?? path.join('xhs-guide-output', draftId));
  await mkdir(path.join(outDir, 'images'), { recursive: true });
  await writeFile(path.join(outDir, 'pack.json'), JSON.stringify(draft.pack, null, 2));
  for (const [imagePath, bytes] of Object.entries(draft.images)) {
    await writeFile(path.join(outDir, imagePath), bytes);
  }
  const zipPath = `${outDir}.lvpack`;
  await writeFile(zipPath, await service.getDraftZip(draftId));
  return { directory: outDir, lvpack: zipPath };
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n\n${HELP_TEXT}\n`);
    return 2;
  }
  const command = parsed.positionals[0];
  const json = parsed.flags.has('json');
  if (!command || parsed.flags.has('help') || command === 'help') {
    io.stdout(`${HELP_TEXT}\n`);
    return 0;
  }
  if (parsed.flags.has('version') || command === 'version') {
    io.stdout(`${await readVersion()}\n`);
    return 0;
  }

  let runtime: Awaited<ReturnType<typeof createRuntime>> | null = null;
  let server: ReturnType<typeof createGatewayServer> | null = null;
  try {
    runtime = await createRuntime();
    const { service } = runtime;
    switch (command) {
      case 'serve': {
        const graph = await createGraphAgentRuntime({
          config: runtime.config,
          service,
          llm: runtime.llmRuntime,
          cookieFor: runtime.cookieFor,
        });
        const modelConfig = new ModelConfigService({
          config: runtime.config,
          llmRuntime: runtime.llmRuntime,
          fetchImpl: runtime.fetchImpl,
        });
        server = createGatewayServer({
          service,
          config: runtime.config,
          token: runtime.token,
          version: await readVersion(),
          graphFeed: graph.feed,
          graphChat: graph.chat,
          agent: graph.agent,
          modelConfig,
          userSessions: runtime.userSessions,
        });
        await new Promise<void>((resolve, reject) => {
          server!.once('error', reject);
          server!.listen(runtime!.config.port, runtime!.config.host, () => resolve());
        });
        io.stdout(`攻略网关已启动：http://${runtime.config.host}:${runtime.config.port}\n`);
        io.stdout(`Token：${runtime.token}\n`);
        io.stdout(`数据目录：${runtime.config.dataDir}\n`);
        io.stdout('App 内置服务地址后无需用户填写；开发者模式下可在助手连接设置里配置地址、Token 与模型。\n');
        await waitForShutdown();
        await new Promise<void>((resolve) => server!.close(() => resolve()));
        return 0;
      }
      case 'mcp': {
        const { runMcpServer } = await import('./mcp.js');
        await runMcpServer(service, await readVersion());
        return 0;
      }
      case 'session': {
        const action = parsed.positionals[1] ?? 'status';
        if (action === 'status') {
          output(io, { session: service.sessionStatus() }, json || true);
          return 0;
        }
        if (action === 'set') {
          let cookie = '';
          const cookieFile = first(parsed.options, 'cookie-file');
          if (parsed.flags.has('stdin')) {
            if (!io.readStdin) throw new Error('当前环境不支持读取标准输入');
            cookie = await io.readStdin();
          } else if (cookieFile) {
            cookie = await readFile(path.resolve(cookieFile), 'utf8');
          } else if (parsed.positionals[2]) {
            cookie = parsed.positionals[2]!;
          } else {
            throw new Error('session set 需要 --stdin、--cookie-file 或位置参数');
          }
          output(io, { session: await service.setCookie(cookie) }, true);
          return 0;
        }
        if (action === 'clear') {
          output(io, { session: await service.clearCookie() }, true);
          return 0;
        }
        if (action === 'verify') {
          output(io, await service.verifySession(), true);
          return 0;
        }
        throw new Error(`未知 session 操作：${action}`);
      }
      case 'search': {
        const keyword = parsed.positionals.slice(1).join(' ').trim() || first(parsed.options, 'keyword') || '';
        const sort = (first(parsed.options, 'sort') ?? 'general') as XhsSort;
        const page = Number(first(parsed.options, 'page') ?? '1');
        const pageSize = Number(first(parsed.options, 'page-size') ?? '20');
        if (!['general', 'latest', 'popular'].includes(sort)) throw new Error('--sort 只能是 general / latest / popular');
        const result = await service.search(keyword, sort, page, pageSize);
        if (json) {
          output(io, result, true);
        } else {
          const lines = result.notes.map(
            (note, index) =>
              `${index + 1}. ${note.title}\n   ${note.noteId} · ${note.author.name} · 赞 ${note.stats.liked} / 藏 ${note.stats.collected} / 评 ${note.stats.commented}\n   ${note.url}`,
          );
          output(io, lines.length > 0 ? lines.join('\n') : '没有搜索结果', false);
        }
        return 0;
      }
      case 'note': {
        const value = parsed.positionals[1];
        if (!value) throw new Error('note 需要链接或 noteId');
        const note = await service.getNote(noteRefOf(value));
        output(io, note, true);
        return 0;
      }
      case 'images': {
        const value = parsed.positionals[1];
        if (!value) throw new Error('images 需要链接或 noteId');
        const limit = Number(first(parsed.options, 'limit') ?? '20');
        const { note, images } = await service.downloadNoteImages(noteRefOf(value), limit);
        const outDir = path.resolve(first(parsed.options, 'out') ?? path.join('xhs-images', note.noteId));
        await mkdir(outDir, { recursive: true });
        const saved: string[] = [];
        for (const image of images) {
          const file = path.join(outDir, path.basename(image.path));
          await writeFile(file, image.bytes);
          saved.push(file);
        }
        output(io, { noteId: note.noteId, title: note.title, images: saved, imageUrls: note.images }, json || true);
        return 0;
      }
      case 'build': {
        const cityValue = first(parsed.options, 'city');
        const noteValues = parsed.options.get('note') ?? [];
        if (!cityValue) throw new Error('build 需要 --city');
        if (noteValues.length === 0) throw new Error('build 至少需要一个 --note');
        const result = await service.buildPack({
          ...(/^\d{6}$/.test(cityValue) ? { cityAdminCode: cityValue } : { cityName: cityValue }),
          ...(first(parsed.options, 'start') ? { startDate: first(parsed.options, 'start') } : {}),
          ...(first(parsed.options, 'end') ? { endDate: first(parsed.options, 'end') } : {}),
          ...(first(parsed.options, 'title') ? { title: first(parsed.options, 'title') } : {}),
          ...(first(parsed.options, 'prefer') ? { preference: first(parsed.options, 'prefer') } : {}),
          notes: noteValues.map(noteRefOf),
          includeImages: !parsed.flags.has('no-images'),
        });
        const files = await writeDraftOutput(service, result.draftId, first(parsed.options, 'out'));
        output(
          io,
          json
            ? { ...result, files }
            : `草稿已生成：${result.draftId}\n模式：${result.mode === 'ai' ? 'AI 规划' : '仅素材（未配置模型）'}\n目录：${files.directory}\n压缩包：${files.lvpack}\n提示：${result.warnings.join('；') || '无'}`,
          json,
        );
        return 0;
      }
      case 'auto': {
        const cityValue = first(parsed.options, 'city');
        if (!cityValue) throw new Error('auto 需要 --city');
        const result = await service.autoPlan({
          ...(/^\d{6}$/.test(cityValue) ? { cityAdminCode: cityValue } : { cityName: cityValue }),
          ...(first(parsed.options, 'instruction') ? { instruction: first(parsed.options, 'instruction') } : {}),
          ...(first(parsed.options, 'start') ? { startDate: first(parsed.options, 'start') } : {}),
          ...(first(parsed.options, 'end') ? { endDate: first(parsed.options, 'end') } : {}),
          ...(first(parsed.options, 'title') ? { title: first(parsed.options, 'title') } : {}),
          includeImages: !parsed.flags.has('no-images'),
        });
        const files = await writeDraftOutput(service, result.draftId, first(parsed.options, 'out'));
        output(
          io,
          json
            ? { ...result, files }
            : `AI 已检索 ${result.candidatesScanned} 篇，采用 ${result.selectedNotes.length} 篇：\n${result.selectedNotes.map((note) => `- ${note.title}`).join('\n')}\n草稿：${result.draftId}\n目录：${files.directory}\n压缩包：${files.lvpack}`,
          json,
        );
        return 0;
      }
      case 'draft': {
        const id = parsed.positionals[1];
        if (!id) throw new Error('draft 需要 draftId');
        output(io, (await service.getDraft(id)).pack, true);
        return 0;
      }
      default:
        throw new Error(`未知命令：${command}`);
    }
  } catch (error) {
    const message = isGuideError(error) ? `[${error.code}] ${error.message}` : error instanceof Error ? error.message : String(error);
    io.stderr(`${message}\n`);
    return isGuideError(error) && error.code === 'BAD_REQUEST' ? 2 : 1;
  } finally {
    if (server) server.close();
    if (runtime) await runtime.service.close().catch(() => undefined);
  }
}
