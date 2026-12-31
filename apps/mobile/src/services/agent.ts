/**
 * 助手服务入口（T34 一期）：全部由 App 本地 Agent 运行时提供，不再经过网关。
 * 保留该文件是为了让页面继续从 services/agent 引入，实现细节位于 local-agent/。
 */
export * from '../local-agent';
