export { CodingAgent } from "./agent.js";
export { scanProject, formatProjectInfo } from "./project-scanner.js";
export { buildCodingPrompt } from "./prompt.js";
export { computeDiff, formatDiff, formatNewFile, formatDiffPlain, formatNewFilePlain } from "./diff.js";
export { createCodingTools } from "./tools/index.js";
export { TelegramCodingBridge } from "./telegram-bridge.js";
export type { CodingAgentOptions, CodingToolEntry, ProjectInfo, FileDiff, DiffHunk, DiffLine, ConfirmFn } from "./types.js";
