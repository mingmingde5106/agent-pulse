import type { ParsedProcess } from './processProbe';

/**
 * Windows PowerShell 5.1 脚本，只能是 ASCII。从 stdin 每行读一个请求，在 stdout 回答：
 *
 *   AP1 <atMs>                                          采样的开头
 *   P <pid> <startedAtMs> <cpuTicks> <workingSetBytes> <command>
 *   N <pid>                                             到远端 443 端口的已建立 TCP 连接
 *   I <idleMs>                                          空闲时长
 *   X <executablePath>                                  主窗口所在程序的路径
 *   END                                                 每个回答的结尾
 *
 * 字段用制表符分隔。输出走脚本自己的 UTF-8 写入器，不受控制台代码页影响。
 */
export const WIN_SHELL_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object System.Text.UTF8Encoding $false
$stdout = New-Object System.IO.StreamWriter -ArgumentList ([Console]::OpenStandardOutput()), $utf8
$stdin = New-Object System.IO.StreamReader -ArgumentList ([Console]::OpenStandardInput()), $utf8
$T = [char]9
$N = [char]10
$commands = @{}
$idleReady = $false

function Send-Reply([string]$text) {
  $stdout.Write($text + 'END' + $N)
  $stdout.Flush()
}

function Write-Sample {
  $sb = New-Object System.Text.StringBuilder
  $null = $sb.Append('AP1' + $T + ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) + $N)
  $names = @{}
  $rows = New-Object System.Collections.Generic.List[object]
  $todo = New-Object System.Collections.Generic.List[int]
  foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
    $start = $null
    $ticks = $null
    try {
      $start = ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds()
      $ticks = $p.TotalProcessorTime.Ticks
    } catch { }
    if ($null -eq $start -or $null -eq $ticks) { continue }
    $key = [string]$p.Id + ':' + [string]$start
    $names[$key] = $p.ProcessName
    if (-not $script:commands.ContainsKey($key)) { $todo.Add($p.Id) }
    $rows.Add(@($p.Id, $start, $ticks, $p.WorkingSet64, $key))
  }
  if ($todo.Count -gt 0) {
    $found = @{}
    try {
      if ($todo.Count -le 32) {
        $filter = ($todo | ForEach-Object { 'ProcessId=' + $_ }) -join ' OR '
        $cim = Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ProcessId,CommandLine,ExecutablePath
      } else {
        $cim = Get-CimInstance -ClassName Win32_Process -Property ProcessId,CommandLine,ExecutablePath
      }
      foreach ($c in $cim) {
        $text = $c.CommandLine
        if (-not $text) { $text = $c.ExecutablePath }
        if ($text) { $found[[int]$c.ProcessId] = $text }
      }
    } catch { }
    foreach ($row in $rows) {
      $key = $row[4]
      if ($script:commands.ContainsKey($key)) { continue }
      $text = $found[[int]$row[0]]
      if (-not $text) { $text = $names[$key] }
      $script:commands[$key] = ([string]$text) -replace '[\\t\\r\\n]', ' '
    }
  }
  $kept = @{}
  foreach ($row in $rows) {
    $key = $row[4]
    $kept[$key] = $script:commands[$key]
    $null = $sb.Append('P' + $T + $row[0] + $T + $row[1] + $T + $row[2] + $T + $row[3] + $T + $kept[$key] + $N)
  }
  $script:commands = $kept
  try {
    $owners = Get-NetTCPConnection -State Established -RemotePort 443 | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($owner in $owners) { $null = $sb.Append('N' + $T + $owner + $N) }
  } catch { }
  Send-Reply $sb.ToString()
}

function Write-Idle {
  if (-not $script:idleReady) {
    try {
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AgentPulseIdle {
  [StructLayout(LayoutKind.Sequential)]
  struct LastInput { public uint Size; public uint Time; }
  [DllImport("user32.dll")]
  static extern bool GetLastInputInfo(ref LastInput info);
  public static long Milliseconds() {
    LastInput info = new LastInput();
    info.Size = (uint)Marshal.SizeOf(typeof(LastInput));
    if (!GetLastInputInfo(ref info)) { return -1; }
    return unchecked((uint)Environment.TickCount - info.Time);
  }
}
'@
    } catch { }
    $script:idleReady = $true
  }
  $ms = -1
  try { $ms = [AgentPulseIdle]::Milliseconds() } catch { }
  Send-Reply ('I' + $T + $ms + $N)
}

function Write-Image([string]$list) {
  $pick = $null
  foreach ($part in ($list -split ',')) {
    $id = 0
    if (-not [int]::TryParse($part, [ref]$id)) { continue }
    $p = $null
    try { $p = [System.Diagnostics.Process]::GetProcessById($id) } catch { }
    if ($null -eq $p) { continue }
    if ($null -eq $pick) { $pick = $id }
    if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $pick = $id; break }
  }
  $image = ''
  if ($null -ne $pick) {
    try {
      $c = Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $pick) -Property ExecutablePath
      if ($c -and $c.ExecutablePath) { $image = [string]$c.ExecutablePath }
    } catch { }
  }
  Send-Reply ('X' + $T + $image + $N)
}

while ($true) {
  $line = $stdin.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq 'sample') { Write-Sample }
  elseif ($line -eq 'idle') { Write-Idle }
  elseif ($line.StartsWith('image ')) { Write-Image $line.Substring(6) }
  else { Send-Reply '' }
}
`;

export interface WinProcessRow {
  pid: number;
  startedAtMs: number;
  /** 内核加用户时间，单位是 100 纳秒，从进程启动起累计。 */
  cpuTicks: number;
  workingSetBytes: number;
  /** 优先 CommandLine，其次 ExecutablePath，最后 ProcessName。 */
  command: string;
}

export interface WinSample {
  atMs: number;
  rows: WinProcessRow[];
  established443: ReadonlySet<number>;
}

/** 缺开头行或 END 行时返回 null。坏的 P 行跳过。 */
export function parseWinSample(text: string): WinSample | null {
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex((line) => line.startsWith('AP1\t'));
  if (header < 0) {
    return null;
  }
  const atMs = Number(lines[header].slice(4));
  if (!Number.isFinite(atMs) || atMs <= 0) {
    return null;
  }
  const rows: WinProcessRow[] = [];
  const established443 = new Set<number>();
  for (const line of lines.slice(header + 1)) {
    if (line === 'END') {
      return { atMs, rows, established443 };
    }
    const fields = line.split('\t');
    if (fields[0] === 'P') {
      const row = parseRow(fields);
      if (row) {
        rows.push(row);
      }
    } else if (fields[0] === 'N') {
      const pid = Number(fields[1]);
      if (Number.isInteger(pid) && pid > 0) {
        established443.add(pid);
      }
    }
  }
  return null;
}

function parseRow(fields: string[]): WinProcessRow | null {
  if (fields.length < 6) {
    return null;
  }
  const [pid, startedAtMs, cpuTicks, workingSetBytes] = fields.slice(1, 5).map(Number);
  const command = fields.slice(5).join(' ').trim();
  if (!Number.isInteger(pid) || pid <= 0 || !command) {
    return null;
  }
  if (![startedAtMs, cpuTicks, workingSetBytes].every((value) => Number.isFinite(value) && value >= 0)) {
    return null;
  }
  return { pid, startedAtMs, cpuTicks, workingSetBytes, command };
}

/**
 * cpu = tick 差 / 毫秒差 / 100。占满一个核是 100，和 ps 的 pcpu 一致。
 * 按 pid 加启动时间找上一轮的同一行，pid 被复用时不会接上旧进程的 tick。
 * 没有上一轮时，cpu 是从启动到现在的平均值。
 */
export function toParsedProcesses(current: WinSample, previous: WinSample | undefined): ParsedProcess[] {
  const before = new Map<string, number>();
  for (const row of previous?.rows ?? []) {
    before.set(rowKey(row), row.cpuTicks);
  }
  const spanMs = previous ? current.atMs - previous.atMs : 0;
  return current.rows.map((row) => {
    const ageMs = Math.max(0, current.atMs - row.startedAtMs);
    const prior = before.get(rowKey(row));
    let cpu = 0;
    if (prior !== undefined && spanMs > 0) {
      cpu = (row.cpuTicks - prior) / spanMs / 100;
    } else if (ageMs > 0) {
      cpu = row.cpuTicks / ageMs / 100;
    }
    return {
      pid: row.pid,
      cpu: Math.max(0, cpu),
      rssKb: row.workingSetBytes / 1024,
      etime: formatEtime(ageMs / 1000),
      command: row.command,
    };
  });
}

function rowKey(row: WinProcessRow): string {
  return `${row.pid}:${row.startedAtMs}`;
}

/** 不满一天是 'hh:mm:ss'，满一天是 'd-hh:mm:ss'，和 ps 的 etime 同一个格式。 */
export function formatEtime(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(whole / 86400);
  const clock = [Math.floor((whole % 86400) / 3600), Math.floor((whole % 3600) / 60), whole % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
  return days > 0 ? `${days}-${clock}` : clock;
}

/** 这个会话里距上一次键盘或鼠标操作的毫秒数，读不到时是 -1。 */
export function parseWinIdle(text: string): number {
  const match = /^I\t(\d+)\r?$/m.exec(text);
  if (!match) {
    return -1;
  }
  const ms = Number(match[1]);
  return Number.isFinite(ms) ? ms : -1;
}

/** 这个 Agent 主窗口所在程序的路径，读不到时是 null。 */
export function parseWinImage(text: string): string | null {
  const match = /^X\t(.*?)\r?$/m.exec(text);
  const image = match ? match[1].trim() : '';
  return image || null;
}
