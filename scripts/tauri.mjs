// `npm run tauri …`: the Tauri CLI, with the local addresses added to the commands that build or serve the app
// (see local-config.mjs). Anything else goes through untouched. The CLI runs the code of every dependency: it gets no
// release key and no publication token, except `signer`, whose own work takes the key (an Android release built here
// comes out unsigned: scripts/release-android.mjs signs it).

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localConfigArgs, localEnv } from './local-config.mjs';
import { withoutPublishSecrets } from './publish-target.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const builds = ['dev', 'build', 'android', 'ios'];
const player = args.some((a) => /tauri\.player\.[a-z.]*conf\.json$/.test(a));
const extra = builds.includes(args[0]) && !args.includes('--config') ? localConfigArgs(root, player ? 'player' : 'base') : [];
const env = args[0] === 'signer' ? localEnv(root) : withoutPublishSecrets(localEnv(root));
const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), ...args, ...extra], { cwd: root, env, stdio: 'inherit' });
process.exit(r.status ?? 1);
