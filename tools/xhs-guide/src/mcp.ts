import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isGuideError } from './errors.js';
import type { GuideService } from './service.js';
import type { NoteRef, XhsSort } from './types.js';

type JsonRecord = Record<string, unknown>;

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonRecord;
}

const noteRefProperties = {
  url: { type: 'string', description: '小红书笔记或分享链接（可免登录解析）' },
  noteId: { type: 'string', description: '24 位小红书笔记 ID；与 url 二选一' },
  xsecToken: { type: 'string', description: '可选，搜索/详情返回的安全令牌' },
  xsecSource: { type: 'string', description: '可选，xsec 来源，默认 pc_search' },
};

const TOOLS: ToolDefinition[] = [
  {
    name: 'xhs_search',
    description: '搜索小红书笔记。综合/最新/最多点赞排序；需要网关已配置登录态。返回标题、作者、互动数据、封面与 noteId。',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '搜索关键词，例如“重庆三日游 路线”' },
        sort: { type: 'string', enum: ['general', 'latest', 'popular'], default: 'general' },
        page: { type: 'integer', minimum: 1, maximum: 50, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 20, default: 20 },
      },
      required: ['keyword'],
      additionalProperties: false,
    },
  },
  {
    name: 'xhs_note',
    description: '读取一篇小红书笔记的正文、作者、互动数据、标签与图片地址。有登录态时走接口，否则用公开页面兜底。',
    inputSchema: {
      type: 'object',
      properties: noteRefProperties,
      additionalProperties: false,
    },
  },
  {
    name: 'xhs_images',
    description: '读取笔记图片。未提供 outputDir 时返回 MCP 图片内容；提供 outputDir 时保存到本机并返回路径。',
    inputSchema: {
      type: 'object',
      properties: {
        ...noteRefProperties,
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 6 },
        outputDir: { type: 'string', description: '可选：保存图片的目录；不提供则直接返回图片内容' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'xhs_resolve_link',
    description: '把小红书分享文案或短链接解析成 noteId、xsecToken 与完整链接。无需登录。',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: '包含小红书链接的文本' } },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'xhs_session_status',
    description: '查看网关的小红书登录态是否已配置（不返回 Cookie 内容）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'lvyou_build_pack',
    description:
      '把所选小红书笔记整理成 Trip Pack 攻略草稿：AI 生成每日路线/景点/美食/指南并校验；未配置模型时仅生成素材草稿。可保存到本机目录。',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '目的地城市名或 6 位行政区代码，例如“重庆”或“500000”' },
        notes: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          items: { type: 'string', description: '小红书链接/分享文案，或 24 位 noteId' },
        },
        startDate: { type: 'string', description: 'YYYY-MM-DD；不填默认今天' },
        endDate: { type: 'string', description: 'YYYY-MM-DD；不填按攻略天数生成' },
        title: { type: 'string', description: '可选行程标题' },
        preference: { type: 'string', description: '可选：用户的偏好（少走路、亲子、想吃火锅等）' },
        includeImages: { type: 'boolean', default: true },
        outputDir: { type: 'string', description: '可选：把 pack.json、images 与 .lvpack 保存到这里' },
      },
      required: ['city', 'notes'],
      additionalProperties: false,
    },
  },
  {
    name: 'lvyou_auto_plan',
    description:
      '用户只给自然语言要求时的主路径：AI 自动按城市/日期/偏好搜索小红书、组合最新与最热笔记、筛选素材并生成 Trip Pack 草稿。需要登录态与模型配置。',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '目的地城市名或 6 位行政区代码' },
        instruction: { type: 'string', description: '自然语言要求，例如“3 天 2 晚，少走路，想吃火锅”' },
        startDate: { type: 'string', description: 'YYYY-MM-DD；可不填' },
        endDate: { type: 'string', description: 'YYYY-MM-DD；可不填' },
        title: { type: 'string', description: '可选行程标题' },
        includeImages: { type: 'boolean', default: true },
        outputDir: { type: 'string', description: '可选：保存 pack.json、images 与 .lvpack 的目录' },
      },
      required: ['city'],
      additionalProperties: false,
    },
  },
];

function textResult(value: unknown, isError = false) {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function asString(args: JsonRecord, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error(`${key} 必须是字符串`);
  return value;
}

function asInteger(args: JsonRecord, key: string, fallback: number): number {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${key} 必须是整数`);
  return value;
}

function refFrom(args: JsonRecord): NoteRef {
  const url = asString(args, 'url');
  const noteId = asString(args, 'noteId');
  const xsecToken = asString(args, 'xsecToken');
  const xsecSource = asString(args, 'xsecSource');
  if (!url && !noteId) throw new Error('需要 url 或 noteId');
  return {
    ...(url ? { url } : {}),
    ...(noteId ? { noteId } : {}),
    ...(xsecToken ? { xsecToken } : {}),
    ...(xsecSource ? { xsecSource } : {}),
  };
}

function noteRefFromString(value: string): NoteRef {
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? { url: trimmed } : { noteId: trimmed };
}

async function callTool(service: GuideService, name: string, args: JsonRecord) {
  switch (name) {
    case 'xhs_search': {
      const keyword = asString(args, 'keyword') ?? '';
      const sort = (asString(args, 'sort') ?? 'general') as XhsSort;
      const page = asInteger(args, 'page', 1);
      const pageSize = asInteger(args, 'pageSize', 20);
      const result = await service.search(keyword, sort, page, pageSize);
      return textResult(result);
    }
    case 'xhs_note': {
      return textResult(await service.getNote(refFrom(args)));
    }
    case 'xhs_images': {
      const limit = asInteger(args, 'limit', 6);
      const { note, images } = await service.downloadNoteImages(refFrom(args), limit);
      const outputDir = asString(args, 'outputDir');
      if (outputDir) {
        const directory = path.resolve(outputDir);
        await mkdir(directory, { recursive: true });
        const saved: string[] = [];
        for (const image of images) {
          const file = path.join(directory, path.basename(image.path));
          await writeFile(file, image.bytes);
          saved.push(file);
        }
        return textResult({ noteId: note.noteId, title: note.title, images: saved, imageUrls: note.images });
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ noteId: note.noteId, title: note.title, count: images.length, imageUrls: note.images }),
          },
          ...images.map((image) => ({
            type: 'image',
            data: Buffer.from(image.bytes).toString('base64'),
            mimeType: image.contentType,
          })),
        ],
      };
    }
    case 'xhs_resolve_link': {
      return textResult(await service.resolveLink(asString(args, 'url') ?? ''));
    }
    case 'xhs_session_status': {
      return textResult({ session: service.sessionStatus() });
    }
    case 'lvyou_build_pack': {
      const city = asString(args, 'city');
      if (!city) throw new Error('city 不能为空');
      const rawNotes = args.notes;
      if (!Array.isArray(rawNotes) || rawNotes.some((item) => typeof item !== 'string')) {
        throw new Error('notes 必须是字符串数组');
      }
      const result = await service.buildPack({
        ...(/^\d{6}$/.test(city) ? { cityAdminCode: city } : { cityName: city }),
        notes: rawNotes.map((item) => noteRefFromString(item as string)),
        ...(asString(args, 'startDate') ? { startDate: asString(args, 'startDate') } : {}),
        ...(asString(args, 'endDate') ? { endDate: asString(args, 'endDate') } : {}),
        ...(asString(args, 'title') ? { title: asString(args, 'title') } : {}),
        ...(asString(args, 'preference') ? { preference: asString(args, 'preference') } : {}),
        includeImages: args.includeImages !== false,
      });
      let files: Record<string, string> | undefined;
      const outputDir = asString(args, 'outputDir');
      if (outputDir) {
        const directory = path.resolve(outputDir);
        await mkdir(path.join(directory, 'images'), { recursive: true });
        const draft = await service.getDraft(result.draftId);
        await writeFile(path.join(directory, 'pack.json'), JSON.stringify(draft.pack, null, 2));
        for (const [imagePath, bytes] of Object.entries(draft.images)) {
          await writeFile(path.join(directory, imagePath), bytes);
        }
        const zipPath = `${directory}.lvpack`;
        await writeFile(zipPath, await service.getDraftZip(result.draftId));
        files = { directory, lvpack: zipPath };
      }
      return textResult({ ...result, ...(files ? { files } : {}) });
    }
    case 'lvyou_auto_plan': {
      const city = asString(args, 'city');
      if (!city) throw new Error('city 不能为空');
      const result = await service.autoPlan({
        ...(/^\d{6}$/.test(city) ? { cityAdminCode: city } : { cityName: city }),
        ...(asString(args, 'instruction') ? { instruction: asString(args, 'instruction') } : {}),
        ...(asString(args, 'startDate') ? { startDate: asString(args, 'startDate') } : {}),
        ...(asString(args, 'endDate') ? { endDate: asString(args, 'endDate') } : {}),
        ...(asString(args, 'title') ? { title: asString(args, 'title') } : {}),
        includeImages: args.includeImages !== false,
      });
      let files: Record<string, string> | undefined;
      const outputDir = asString(args, 'outputDir');
      if (outputDir) {
        const directory = path.resolve(outputDir);
        await mkdir(path.join(directory, 'images'), { recursive: true });
        const draft = await service.getDraft(result.draftId);
        await writeFile(path.join(directory, 'pack.json'), JSON.stringify(draft.pack, null, 2));
        for (const [imagePath, bytes] of Object.entries(draft.images)) {
          await writeFile(path.join(directory, imagePath), bytes);
        }
        const zipPath = `${directory}.lvpack`;
        await writeFile(zipPath, await service.getDraftZip(result.draftId));
        files = { directory, lvpack: zipPath };
      }
      return textResult({ ...result, ...(files ? { files } : {}) });
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

/**
 * MCP stdio server：每行一个 JSON-RPC 请求；日志只允许写 stderr，避免污染协议流。
 */
export async function runMcpServer(service: GuideService, version: string): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (id: unknown, result: unknown) => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  };
  const sendError = (id: unknown, code: number, message: string) => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
  };

  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: JsonRecord;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not object');
      message = parsed as JsonRecord;
    } catch {
      sendError(null, -32700, '无法解析 JSON-RPC 消息');
      continue;
    }
    const id = message.id;
    const method = typeof message.method === 'string' ? message.method : '';
    const params = typeof message.params === 'object' && message.params !== null ? (message.params as JsonRecord) : {};
    if (id === undefined) continue;
    if (method === 'initialize') {
      send(id, {
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'lvyou-xhs-guide', version },
        instructions:
          '先用 xhs_search 找候选（最新/最多点赞），用 xhs_note 读正文，再用 lvyou_build_pack 生成 Trip Pack；写入手机本地需由用户在 App 中确认。',
      });
      continue;
    }
    if (method === 'ping') {
      send(id, {});
      continue;
    }
    if (method === 'tools/list') {
      send(id, { tools: TOOLS });
      continue;
    }
    if (method === 'tools/call') {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = typeof params.arguments === 'object' && params.arguments !== null ? (params.arguments as JsonRecord) : {};
      try {
        send(id, await callTool(service, name, args));
      } catch (error) {
        const message = isGuideError(error) ? `[${error.code}] ${error.message}` : error instanceof Error ? error.message : String(error);
        send(id, textResult(message, true));
      }
      continue;
    }
    sendError(id, -32601, `不支持的方法：${method}`);
  }
}
