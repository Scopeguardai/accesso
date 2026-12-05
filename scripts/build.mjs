#!/usr/bin/env node
/**
 * `npm run build`: the production build, except on a preview copy (VOILA_MODE=preview),
 * which runs as a development server and needs none (scripts/preview.mjs).
 */
import { spawn } from 'node:child_process';

if (process.env.VOILA_MODE === 'preview') {
  console.log('[voila] Preview copy: no production build needed, it runs in development mode.');
  process.exit(0);
}
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const build = spawn(npx, ['next', 'build'], { stdio: 'inherit' });
build.on('exit', (code) => process.exit(code ?? 1));
