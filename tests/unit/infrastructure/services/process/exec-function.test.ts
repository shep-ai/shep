/**
 * The shared ExecFunction runs git with an English message locale.
 *
 * Git services classify failures by git's own messages ("CONFLICT", "not a
 * valid branch", "diverged", …). On a machine whose locale is, say, de_DE,
 * git translates those messages and the classification silently falls back to
 * a generic error, so `LC_ALL=C` is pinned for git calls only.
 */

import { describe, it, expect, vi } from 'vitest';
import { createExecFunction } from '@/infrastructure/services/process/exec-function.js';

interface Call {
  file: string;
  args: string[];
  options?: { env?: NodeJS.ProcessEnv };
}

function recordingExec(isWindows = false) {
  const calls: Call[] = [];
  const exec = createExecFunction({
    isWindows,
    execFileAsync: vi.fn(async (file: string, args: string[], options?: object) => {
      calls.push({ file, args, options: options as Call['options'] });
      return { stdout: '', stderr: '' };
    }),
    resolveExecutable: async () => null,
    comspec: 'cmd.exe',
  });
  return { exec, calls };
}

describe('createExecFunction — git message locale', () => {
  it('runs git with LC_ALL=C on top of the process environment', async () => {
    const { exec, calls } = recordingExec();
    await exec('git', ['status'], { cwd: '/repo' });

    const env = calls[0].options?.env;
    expect(env?.LC_ALL).toBe('C');
    expect(env?.PATH).toBe(process.env.PATH);
    expect(calls[0].options).toMatchObject({ cwd: '/repo' });
  });

  it('keeps an explicit env a caller passes to git and still pins the locale', async () => {
    const { exec, calls } = recordingExec();
    await exec('git', ['rebase', '--continue'], { env: { GIT_EDITOR: 'true', LC_ALL: 'de_DE' } });

    const env = calls[0].options?.env;
    expect(env?.GIT_EDITOR).toBe('true');
    expect(env?.LC_ALL).toBe('C');
  });

  it('leaves the options of other commands untouched', async () => {
    const { exec, calls } = recordingExec();
    await exec('gh', ['pr', 'view'], { cwd: '/repo' });

    expect(calls[0].options).toEqual({ cwd: '/repo' });
  });

  it('pins the locale for git on Windows as well', async () => {
    const { exec, calls } = recordingExec(true);
    await exec('git', ['status'], { cwd: 'C:\\repo' });

    expect(calls[0].options?.env?.LC_ALL).toBe('C');
  });
});
