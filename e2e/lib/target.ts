// Gdzie testujemy. Trzy tryby:
//   local    (domyślny) – atrapa i zbudowany backend+frontend uruchamiane jako procesy,
//   docker   (E2E_TARGET=docker) – obraz produkcyjny z docker/Dockerfile przez compose.dev.yaml,
//   external (E2E_BASE_URL + E2E_MOCK_URL) – coś już działającego; E2E_RESTART_CMD restartuje aplikację.
import { execFileSync, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const e2eDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(e2eDir, '..');
const runDir = path.join(e2eDir, '.run');
const stateFile = path.join(runDir, 'state.json');

const appPort = Number(process.env.E2E_APP_PORT ?? 8455);
const mockPort = Number(process.env.E2E_MOCK_PORT ?? 2299);
const mode: 'local' | 'docker' | 'external' = process.env.E2E_BASE_URL
  ? 'external' : process.env.E2E_TARGET === 'docker' ? 'docker' : 'local';

export const target = {
  mode,
  baseUrl: process.env.E2E_BASE_URL?.replace(/\/+$/, '') ?? `http://localhost:${appPort}`,
  mockUrl: process.env.E2E_MOCK_URL?.replace(/\/+$/, '') ?? `http://127.0.0.1:${mockPort}`,
  canRestart: mode !== 'external' || !!process.env.E2E_RESTART_CMD,
};

interface State { mock: number; app: number; dataDir: string }
const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8')) as State;
const writeState = (s: State) => fs.writeFileSync(stateFile, JSON.stringify(s));

function start(name: string, cwd: string, args: string[], env: Record<string, string>): number {
  const log = fs.openSync(path.join(runDir, `${name}.log`), 'a');
  // osobna grupa procesów, żeby dało się zabić także dzieci
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', log, log] });
  child.unref();
  fs.closeSync(log);
  return child.pid!;
}

const alive = (pid: number) => {
  try { process.kill(pid, 0); } catch { return false; }
  // zombie (rodzic jeszcze nie odebrał) też uznajemy za zakończony
  try { return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return true; }
};

async function stop(pid: number): Promise<void> {
  try { process.kill(-pid, 'SIGTERM'); } catch { return; }
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive(pid)) process.kill(-pid, 'SIGKILL');
}

const startApp = (dataDir: string) => start('app', path.join(root, 'backend'), ['dist/server.js'], {
  IMMICH_URL: target.mockUrl,
  TLS_MODE: 'proxy',
  PORT: String(appPort),
  DATA_DIR: dataDir,
  STATIC_DIR: path.join(root, 'frontend', 'dist'),
  LOGIN_LIMIT: '1000',
  UNDO_MS: '5000',
});

function compose(...args: string[]): void {
  execFileSync('docker', [
    'compose', '-p', 'catswipe-e2e', '-f', path.join(root, 'compose.dev.yaml'), '-f', path.join(e2eDir, 'compose.e2e.yaml'), ...args,
  ], { stdio: 'inherit', env: { ...process.env, DEV_PORT: String(appPort), E2E_MOCK_PORT: String(mockPort) } });
}

export async function waitForApp(timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`${target.baseUrl}/api/health`);
      if (res.ok && ((await res.json()) as { immich: boolean }).immich) return;
    } catch { /* jeszcze nie słucha */ }
    if (Date.now() > end) throw new Error(`App at ${target.baseUrl} not ready (logs: ${runDir}/*.log)`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

export async function setup(): Promise<void> {
  if (mode === 'docker') compose('up', '-d', '--build', '--wait');
  if (mode === 'local') {
    for (const file of ['backend/dist/server.js', 'frontend/dist/index.html']) {
      if (!fs.existsSync(path.join(root, file))) throw new Error(`${file} missing: run "npm run build" in backend and frontend`);
    }
    // cudzy serwer na tych portach dałby wyniki nie z tego kodu
    for (const url of [target.baseUrl, target.mockUrl]) {
      if (await fetch(url).then(() => true, () => false)) throw new Error(`${url} is already in use`);
    }
    fs.rmSync(runDir, { recursive: true, force: true });
    fs.mkdirSync(runDir, { recursive: true });
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-e2e-'));
    const mock = start('mock', path.join(root, 'backend'), ['--import', 'tsx', 'test/mock-immich.ts'], { MOCK_PORT: String(mockPort) });
    writeState({ mock, app: startApp(dataDir), dataDir });
  }
  await waitForApp();
}

export async function teardown(): Promise<void> {
  if (mode === 'docker') compose('down', '-v');
  if (mode === 'local' && fs.existsSync(stateFile)) {
    const s = readState();
    await stop(s.app);
    await stop(s.mock);
    fs.rmSync(s.dataDir, { recursive: true, force: true });
  }
}

/** Restart aplikacji (jak restart kontenera); dane w DATA_DIR zostają. */
export async function restartApp(): Promise<void> {
  if (mode === 'docker') compose('restart', 'catswipe');
  else if (mode === 'external') execSync(process.env.E2E_RESTART_CMD!, { stdio: 'inherit' });
  else {
    const s = readState();
    await stop(s.app);
    writeState({ ...s, app: startApp(s.dataDir) });
  }
  await waitForApp();
}
