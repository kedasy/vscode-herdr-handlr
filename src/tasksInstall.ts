import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const VERSION = '0.10.1';
const DIGESTS: Readonly<Record<string, string>> = {
  'darwin_amd64': '968a8f3a9d6d0ed4b53853408b928be33ffdd5af8ea8a5e121d5b85adb72b316',
  'darwin_arm64': 'a4c3d6683c81129fc2690385ef6a48535c5f0bc80bef30f99a1602d0177b9f1a',
  'linux_amd64': 'a5b24c80de7a85b6ac27ee00182cac58460cd0c74ac1cf9baa9d1dba4b7cce3c',
  'linux_arm64': '72005d04c619b657e5516fb394c4e4ef74c3e6086a339eb7132e39e87b730742',
};

async function available(binary: string): Promise<boolean> {
  try {
    await exec(binary, ['version'], { timeout: 5_000 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function ensureTasksBinary(storage: string, configured?: string): Promise<string> {
  if (configured) {
    if (await available(configured)) return configured;
    throw new Error('Set Herdr: Tasks Binary Path to an existing htask executable.');
  }
  const managed = join(storage, 'htask');
  for (const candidate of [join(homedir(), '.local', 'bin', 'htask'), 'htask', managed]) {
    if (await available(candidate)) return candidate;
  }
  const platform = process.platform + '_' + (process.arch === 'x64' ? 'amd64' : process.arch);
  const expected = DIGESTS[platform];
  if (!expected) throw new Error('Automatic htask installation is unavailable on this platform. Set Herdr: Tasks Binary Path to an existing executable.');

  const url = 'https://github.com/husniadil/herdr-tasks/releases/download/v' + VERSION + '/htask_' + VERSION + '_' + platform + '.tar.gz';
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error('Could not download htask (HTTP ' + response.status + ').');
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(archive).digest('hex') !== expected) {
    throw new Error('The downloaded htask archive failed its checksum.');
  }
  await mkdir(storage, { recursive: true });
  const temporary = await mkdtemp(join(storage, 'install-'));
  try {
    const source = join(temporary, 'htask.tar.gz');
    const binary = join(temporary, 'htask');
    await writeFile(source, archive);
    await exec('tar', ['-xzf', source, '-C', temporary, 'htask'], { timeout: 10_000 });
    await chmod(binary, 0o755);
    await rename(binary, managed);
    return managed;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
