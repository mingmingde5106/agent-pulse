import * as os from 'os';
import * as path from 'path';

export type HostOs = 'darwin' | 'win32' | 'other';

export interface Host {
  readonly os: HostOs;
  readonly home: string;
  /** macOS 是 ~/Library/Application Support，Windows 是 %APPDATA%（Roaming），其它系统是 ~/.config。 */
  readonly appData: string;
}

/** 数据放在用户应用数据目录下的客户端。 */
export type AppDataName = 'Cursor' | 'Workbuddy' | 'Doubao';

/** 不读当前系统，所以 Mac 上的检查也能造一个 Windows 的 Host。 */
export function hostFor(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): Host {
  if (platform === 'darwin') {
    return { os: 'darwin', home, appData: path.posix.join(home, 'Library', 'Application Support') };
  }
  if (platform === 'win32') {
    const roaming = env.APPDATA?.trim();
    return { os: 'win32', home, appData: roaming || path.win32.join(home, 'AppData', 'Roaming') };
  }
  return { os: 'other', home, appData: path.posix.join(home, '.config') };
}

export const HOST: Host = hostFor(process.platform, os.homedir(), process.env);

/** Windows 路径在任何机器上都用 path.win32 拼。 */
export function hostPath(host: Host): path.PlatformPath {
  return host.os === 'win32' ? path.win32 : path.posix;
}

export function appDataDir(host: Host, name: AppDataName): string {
  return hostPath(host).join(host.appData, name);
}

export function desktopDataDir(host: Host): string {
  return hostPath(host).join(host.appData, 'AgentPulse');
}

/** 这个系统没有透明窗口时是 null。 */
export function overlayBinary(host: Host, extensionPath: string): string | null {
  switch (host.os) {
    case 'darwin':
      return path.posix.join(extensionPath, 'bin', 'pet-overlay');
    case 'win32':
      return path.win32.join(extensionPath, 'bin', 'win32', 'pet-overlay.exe');
    case 'other':
      return null;
  }
}

/** 内置 node:sqlite 打不开时用的程序。packageRoot 是放 package.json 的目录。 */
export function sqliteBinary(host: Host, packageRoot: string): string {
  switch (host.os) {
    case 'darwin':
      return '/usr/bin/sqlite3';
    case 'win32':
      return path.win32.join(packageRoot, 'bin', 'win32', 'sqlite3.exe');
    case 'other':
      return 'sqlite3';
  }
}

export interface LaunchSpec {
  file: string;
  args: readonly string[];
  /** true 时退出码为 0 才算成功，用于 open、osascript、cmd start。false 时程序启动起来就算成功，用于图形程序和 wt.exe。 */
  wait: boolean;
}

/** 按顺序尝试。macOS 逐个打开应用名。Windows 重新启动正在运行的那个程序，单实例应用会把已有窗口提到前面。 */
export function appLaunches(host: Host, appNames: readonly string[], runningImage: string | null): LaunchSpec[] {
  switch (host.os) {
    case 'darwin':
      return appNames.map((name) => ({ file: 'open', args: ['-a', name], wait: true }));
    case 'win32':
      return runningImage ? [{ file: runningImage, args: [], wait: false }] : [];
    case 'other':
      return [];
  }
}

/** 可以放进命令行的 Codex 对话 id。 */
export type CodexDialogId = string & { readonly __brand: 'CodexDialogId' };

export function isCodexDialogId(value: string): value is CodexDialogId {
  return /^[A-Za-z0-9-]{16,80}$/.test(value);
}

/** 按顺序尝试。要经过 cmd /k，因为 CreateProcess 找不到 codex.cmd。 */
export function codexResumeLaunches(host: Host, dialogId: CodexDialogId): LaunchSpec[] {
  switch (host.os) {
    case 'darwin':
      return [{
        file: 'osascript',
        args: ['-e', `tell application "Terminal" to do script "codex resume ${dialogId}"`],
        wait: true,
      }];
    case 'win32':
      return [
        { file: 'wt.exe', args: ['-w', '0', 'new-tab', 'cmd', '/k', 'codex', 'resume', dialogId], wait: false },
        { file: 'cmd.exe', args: ['/c', 'start', '', 'cmd', '/k', 'codex', 'resume', dialogId], wait: true },
      ];
    case 'other':
      return [];
  }
}

export function terminalLaunches(host: Host): LaunchSpec[] {
  if (host.os === 'win32') {
    return [
      { file: 'wt.exe', args: [], wait: false },
      { file: 'cmd.exe', args: ['/c', 'start', 'cmd.exe'], wait: true },
    ];
  }
  return appLaunches(host, ['Terminal'], null);
}

/** 扩展进程带着 ELECTRON_RUN_AS_NODE=1。它启动的 Electron 应用继承这个变量后，会当成纯 Node 运行。 */
export function launchEnv(host: Host, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (host.os !== 'win32') {
    return env;
  }
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    const name = key.toUpperCase();
    if (name === 'ELECTRON_RUN_AS_NODE' || name === 'ELECTRON_NO_ATTACH_CONSOLE' || name.startsWith('VSCODE_')) {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}
