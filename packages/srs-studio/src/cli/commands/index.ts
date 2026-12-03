import type { CliCommand } from '../command.js';
import { command as check } from './check.js';
import { command as describe } from './describe.js';
import { command as edit } from './edit.js';
import { command as exportMd } from './export.js';
import { command as fmt } from './fmt.js';
import { command as init } from './init.js';
import { command as mcp } from './mcp.js';
import { command as mergeItems } from './merge-items.js';
import { command as move } from './move.js';
import { command as overview } from './overview.js';
import { command as propose } from './propose.js';
import { command as renumber } from './renumber.js';
import { command as repair } from './repair.js';
import { command as revert } from './revert.js';
import { command as serve } from './serve.js';
import { command as show } from './show.js';
import { command as verdict } from './verdict.js';
import { command as withdraw } from './withdraw.js';

// The one list of commands, in help order. There is deliberately no accept, reject or defer: those are
// the owner's decisions and happen only in the client (`serve`).
export const commands: readonly CliCommand[] = [
  init,
  propose,
  edit,
  move,
  revert,
  withdraw,
  show,
  overview,
  describe,
  check,
  fmt,
  repair,
  renumber,
  mergeItems,
  exportMd,
  verdict,
  serve,
  mcp,
];
