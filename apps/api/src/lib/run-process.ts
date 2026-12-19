import { spawn } from 'node:child_process';

export interface RunProcessOptions {
  /** Aborting kills the process and everything it started. */
  signal?: AbortSignal;
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
}

/** Error text kept from a failed tool; enough for the cause, not the whole log. */
const STDERR_TAIL = 2000;

/**
 * What the media tools may know about this process. They handle files and pages from anywhere, so
 * they get what they need to run and nothing else: no database, storage or sign-in settings.
 */
const CHILD_ENV = new Set([
  ...['PATH', 'HOME', 'USER', 'TMPDIR', 'TZ', 'LANG', 'LC_ALL', 'LC_CTYPE', 'XDG_CACHE_HOME'],
  ...['HF_HOME', 'HF_HUB_OFFLINE', 'TORCH_HOME', 'OMP_NUM_THREADS', 'NUMBA_CACHE_DIR', 'MPLCONFIGDIR'],
  ...['NUIT_BEAT_THIS_CHECKPOINT', 'NUIT_OFFLINE', 'SSL_CERT_FILE', 'SSL_CERT_DIR'],
  ...['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'],
]);

export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => CHILD_ENV.has(name)));
}

/** Run a command to completion. Rejects with the end of its stderr when it fails. */
export function runProcess(command: string, args: string[], options: RunProcessOptions = {}): Promise<void> {
  const { signal, onStdout, onStderr } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    // Its own process group, so that the helpers it spawns (ffmpeg) stop with it.
    const proc = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: childEnv() });
    let stderr = '';

    const kill = () => {
      if (proc.pid === undefined) return;
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    };
    signal?.addEventListener('abort', kill, { once: true });

    proc.stdout.on('data', (chunk: Buffer) => onStdout?.(chunk.toString()));
    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-STDERR_TAIL);
      onStderr?.(text);
    });
    proc.on('error', (err) => {
      signal?.removeEventListener('abort', kill);
      reject(err);
    });
    proc.on('close', (code, killedBy) => {
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) reject(signal.reason);
      else if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${killedBy ?? `code ${code}`}: ${stderr.trim().slice(-500)}`));
    });
  });
}
