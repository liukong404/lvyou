import routePlanning from './skills/route-planning.md?raw';

export interface SkillInfo {
  name: string;
  description: string;
  when: string;
  content: string;
}

export interface SkillRegistry {
  list(): SkillInfo[];
  get(name: string): SkillInfo | null;
}

interface SkillSource {
  name: string;
  description: string;
  when: string;
  content: string;
}

/**
 * 随包技能内容来自 `tools/xhs-guide/skills/`（T34 一期迁移）。
 * 这里直接固化 Markdown 文本，避免运行时依赖 Node 文件系统。
 */
const SKILL_SOURCES: readonly SkillSource[] = [
  {
    name: 'route-planning',
    description: '从图库路线中规划按天行程，处理城市、天数、住宿和偏好',
    when: '用户询问某城市几天怎么玩、要路线方案、想吃火锅、少走路、住某片区等',
    content: routePlanning.trim(),
  },
];

export function loadSkillRegistry(): SkillRegistry {
  const skills = SKILL_SOURCES.map((skill) => ({ ...skill }));
  return {
    list: () => skills.map((skill) => ({ ...skill })),
    get: (name: string) => {
      const found = skills.find((skill) => skill.name === name);
      return found ? { ...found } : null;
    },
  };
}
