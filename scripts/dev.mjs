// Runs the API server and the Vite dev server together.
import { spawn } from 'node:child_process';

const run = (args) => spawn('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
const children = [run(['tsx', 'watch', 'src/server/index.ts']), run(['vite', '--host'])];
const stop = () => children.forEach((c) => c.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((c) => c.on('exit', stop));
