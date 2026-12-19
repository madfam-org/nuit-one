import { describe, expect, it, vi } from 'vitest';
import { parseDemucsPercent } from './demucs.js';
import { childEnv, runProcess } from './run-process.js';

describe('runProcess', () => {
  it('reports output and the cause of a failure', async () => {
    let stdout = '';
    await runProcess('sh', ['-c', 'echo hello'], { onStdout: (text) => (stdout += text) });
    expect(stdout).toBe('hello\n');
    await expect(runProcess('sh', ['-c', 'echo broken >&2; exit 3'])).rejects.toThrow('sh exited with code 3: broken');
    await expect(runProcess('/nonexistent/tool', [])).rejects.toThrow('ENOENT');
  });

  it('kills the process and its children when aborted', async () => {
    const controller = new AbortController();
    let child = 0;
    const running = runProcess('sh', ['-c', 'sleep 60 & echo $!; wait'], {
      signal: controller.signal,
      onStdout: (text) => {
        child = Number(text);
        controller.abort(new Error('stopped'));
      },
    });
    await expect(running).rejects.toThrow('stopped');
    // Dead at once, and gone when init has reaped it.
    await vi.waitFor(() => expect(() => process.kill(child, 0)).toThrow('ESRCH'), 5_000);
    await expect(runProcess('sh', ['-c', 'true'], { signal: controller.signal })).rejects.toThrow('stopped');
  });
});

describe('childEnv', () => {
  it('passes what a tool needs to run and none of the service settings', async () => {
    const settings = {
      PATH: '/bin:/usr/bin',
      HOME: '/home/nuit',
      TORCH_HOME: '/opt/models/torch',
      DATABASE_URL: 'postgres://example',
      R2_SECRET_ACCESS_KEY: 'x',
      JANUA_CLIENT_SECRET: 'x',
      SESSION_SECRET: 'x',
    };
    expect(Object.keys(childEnv(settings)).sort()).toEqual(['HOME', 'PATH', 'TORCH_HOME']);

    vi.stubEnv('DATABASE_URL', 'postgres://example');
    let seen = '';
    await runProcess('env', [], { onStdout: (text) => (seen += text) });
    vi.unstubAllEnvs();
    expect(seen).toContain('PATH=');
    expect(seen).not.toContain('DATABASE_URL');
  });
});

describe('parseDemucsPercent', () => {
  it('reads the latest value of a progress bar', () => {
    expect(parseDemucsPercent('  0%|     | 0.0/10\r 45%|####  | 4.5/10\r')).toBe(45);
    expect(parseDemucsPercent('Separating track input.wav')).toBeNull();
  });
});
