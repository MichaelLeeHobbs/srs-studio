// prepublishOnly guard for the published packages. Only `pnpm publish` rewrites `workspace:*` dependencies to
// real versions and applies `publishConfig.exports`; `npm publish` or `yarn publish` would ship a package that
// cannot install or that points its exports at TypeScript source.
const agent = process.env.npm_config_user_agent ?? '';

if (!agent.startsWith('pnpm/')) {
  console.error(`Publish this package with pnpm publish, not ${agent.split(' ')[0] || 'this tool'}: only pnpm rewrites workspace:* and applies publishConfig.exports.`);
  process.exit(1);
}
