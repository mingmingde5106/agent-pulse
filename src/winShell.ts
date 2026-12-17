import { ChildProcess, spawn } from 'child_process';
import { Socket } from 'net';
import { WIN_SHELL_SCRIPT } from './probes/winProcess';

export type WinShellRequest =
  | { kind: 'sample' }
  | { kind: 'idle' }
  | { kind: 'image'; pids: readonly number[] };

/** 进程探针和久坐计时共用一个常驻 PowerShell。它只有一个 stdin，所以请求经 `queue` 一个接一个发。 */
export class WinShell {
  private child: ChildProcess | undefined;
  private queue: Promise<string> = Promise.resolve('');

  constructor(private readonly executable = 'powershell.exe') {}

  /** 当前子进程的 pid。探针要把它从自己的采样里去掉。 */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  /** 返回到 END 行为止的文本。超时或子进程退出时返回 ''，下一次请求会重新启动它。 */
  request(request: WinShellRequest, timeoutMs: number): Promise<string> {
    const line = requestLine(request);
    if (!line) {
      return Promise.resolve('');
    }
    const run = this.queue.then(() => this.exchange(line, timeoutMs));
    this.queue = run.catch(() => '');
    return run;
  }

  dispose(): void {
    this.child?.kill();
    this.child = undefined;
  }

  private exchange(line: string, timeoutMs: number): Promise<string> {
    const child = this.ensureChild();
    const { stdin, stdout } = child;
    if (!stdin || !stdout) {
      return Promise.resolve('');
    }
    return new Promise((resolve) => {
      let text = '';
      const finish = (value: string): void => {
        clearTimeout(timer);
        stdout.off('data', onData);
        child.off('exit', onGone);
        child.off('error', onGone);
        hold(child, false);
        resolve(value);
      };
      const onData = (chunk: string): void => {
        text += chunk;
        const end = /(^|\n)END\r?\n/.exec(text);
        if (end) {
          finish(text.slice(0, end.index + end[0].length));
        }
      };
      const onGone = (): void => {
        this.forget(child);
        finish('');
      };
      const timer = setTimeout(() => {
        this.forget(child);
        child.kill();
        finish('');
      }, timeoutMs);
      hold(child, true);
      stdout.on('data', onData);
      child.once('exit', onGone);
      child.once('error', onGone);
      stdin.write(`${line}\n`);
    });
  }

  private ensureChild(): ChildProcess {
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return this.child;
    }
    const encoded = Buffer.from(WIN_SHELL_SCRIPT, 'utf16le').toString('base64');
    const child = spawn(
      this.executable,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
    );
    child.stdout?.setEncoding('utf8');
    child.stdin?.on('error', () => undefined);
    child.on('error', () => this.forget(child));
    child.once('exit', () => this.forget(child));
    this.child = child;
    return child;
  }

  private forget(child: ChildProcess): void {
    if (this.child === child) {
      this.child = undefined;
    }
  }
}

let shared: WinShell | undefined;

export function sharedWinShell(): WinShell {
  shared ??= new WinShell();
  return shared;
}

function requestLine(request: WinShellRequest): string {
  switch (request.kind) {
    case 'sample':
      return 'sample';
    case 'idle':
      return 'idle';
    case 'image': {
      const pids = request.pids.filter((pid) => Number.isInteger(pid) && pid > 0);
      return pids.length > 0 ? `image ${pids.join(',')}` : '';
    }
  }
}

/** 只在请求进行中占住事件循环，所以一次性的命令行调用拿到最后一个回答就能退出。 */
function hold(child: ChildProcess, held: boolean): void {
  for (const stream of [child.stdin, child.stdout]) {
    if (stream instanceof Socket) {
      if (held) {
        stream.ref();
      } else {
        stream.unref();
      }
    }
  }
  if (held) {
    child.ref();
  } else {
    child.unref();
  }
}
