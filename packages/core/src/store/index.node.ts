export { headOf, withFileLock } from './fs.node.js';
export {
  StaleWriteError,
  createItem,
  fmt,
  itemFile,
  loadTree,
  readItem,
  writeItem,
  type FmtResult,
  type ItemFor,
  type LoadProblem,
  type LoadedItem,
  type SrsTree,
  type WriteResult,
} from './items.node.js';
export { mergeItems, type MergeItemsInput, type MergeItemsResult } from './merge-items.node.js';
export { repair, type RepairReport, type RepairedFile } from './repair.node.js';
export { repairItem, type RepairResult, type Renumbered } from './repair.js';
export { LOCAL_STATE_DIR, runtimePaths, type RuntimePaths } from './runtime-paths.node.js';

export { readText, replaceFile } from './fs.node.js';
