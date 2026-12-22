import { AGENT_COLOR } from '../types';

const DASHBOARD_STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { height: 100%; }
body {
  margin: 0;
  padding: 16px 18px 24px;
  background: var(--vscode-editor-background, #1f1f1f);
  color: var(--vscode-foreground, #cccccc);
  font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: var(--vscode-font-size, 13px);
  line-height: 1.45;
}
button, input { font: inherit; color: inherit; }
button {
  appearance: none;
  border: 0;
  border-radius: 6px;
  padding: 5px 10px;
  cursor: pointer;
}
button:focus-visible {
  outline: 1px solid var(--vscode-focusBorder, #007fd4);
  outline-offset: 2px;
}
h1, h2, p { margin: 0; }
.page { max-width: 1080px; margin: 0 auto; }
.hero, .stat, .card {
  background: var(--vscode-editor-background, #1f1f1f);
  border: 1px solid var(--vscode-panel-border, #2b2b2b);
  border-radius: 10px;
}
.hero {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  position: relative;
  overflow: hidden;
}
.hero::after {
  content: "";
  position: absolute;
  width: 92px;
  height: 92px;
  right: -24px;
  top: -28px;
  border: 1px solid var(--vscode-panel-border, #2b2b2b);
  border-radius: 50%;
  opacity: 0.85;
  pointer-events: none;
}
.eyebrow, .updated, .category, .metrics, .stat span {
  color: var(--vscode-descriptionForeground, #9d9d9d);
}
.eyebrow {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
h1 { font-size: 15px; font-weight: 650; margin-top: 2px; }
.updated { margin-top: 4px; font-variant-numeric: tabular-nums; }
.toolbar { display: flex; gap: 6px; align-items: flex-start; flex-wrap: wrap; z-index: 1; }
.primary {
  background: var(--vscode-button-background, #0e639c);
  color: var(--vscode-button-foreground, #ffffff);
}
.primary:hover { background: var(--vscode-button-hoverBackground, #1177bb); }
.ghost {
  background: var(--vscode-button-secondaryBackground, #3a3d41);
  color: var(--vscode-button-secondaryForeground, #cccccc);
}
.ghost:hover { background: var(--vscode-button-secondaryHoverBackground, #45494e); }
.stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin: 10px 0;
}
.stat { padding: 8px 10px; min-width: 0; }
.stat span, .stat small {
  display: block;
  font-size: 11px;
}
.stat strong {
  display: block;
  margin-top: 3px;
  font-size: 16px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.stat.running strong { color: #10b981; }
.stat.waiting strong { color: #f59e0b; }
.stat.idle strong { color: #64748b; }
.stat.resource strong { font-size: 13px; line-height: 1.35; }
.grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
.card { padding: 10px 12px; border-left: 3px solid transparent; }
.card.running { border-left-color: #10b981; }
.card.waiting {
  border-color: #f59e0b;
  border-left-color: #f59e0b;
  animation: card-pulse 1.8s ease-in-out infinite;
}
.card.idle { border-left-color: #64748b; }
.card.offline { opacity: 0.78; }
.card-head, .actions { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.actions { align-items: stretch; }
.titles { min-width: 0; }
.name { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 650; }
.src-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.category {
  display: inline-block;
  margin-top: 2px;
  font-size: 11px;
}
.badge {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  border-radius: 999px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.badge.running { color: #10b981; background: rgba(16, 185, 129, 0.14); }
.badge.waiting { color: #f59e0b; background: rgba(245, 158, 11, 0.16); }
.badge.idle { color: #94a3b8; background: rgba(100, 116, 139, 0.16); }
.badge.offline { color: #6b7280; background: rgba(107, 114, 128, 0.16); }
.lamp {
  width: 7px;
  height: 7px;
  margin-right: 5px;
  border-radius: 99px;
  background: currentColor;
  display: inline-block;
}
.badge.running .lamp, .badge.waiting .lamp { animation: lamp 1.5s ease-in-out infinite; }
.metrics {
  margin: 8px 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  word-break: break-word;
}
.summary {
  margin: 0 0 8px;
  padding: 8px;
  min-height: 34px;
  border-radius: 6px;
  background: var(--vscode-textCodeBlock-background, rgba(127, 127, 127, 0.16));
  color: var(--vscode-foreground, #cccccc);
  font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.dialogs {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dialog {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--vscode-textCodeBlock-background, rgba(127, 127, 127, 0.12));
}
.dialog-name {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
  font-size: 12px;
}
.dialog-name b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 550;
}
.dialog-detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--vscode-descriptionForeground, #9d9d9d);
}
.dialog-side {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  font-variant-numeric: tabular-nums;
}
.dialog.running .dialog-side { color: #10b981; }
.dialog.waiting .dialog-side { color: #f59e0b; }
.dialog.unread { box-shadow: inset 3px 0 0 #c06a18; }
.dialog.read { opacity: 0.48; }
.dialog .ack {
  flex: 0 0 auto;
  border: 1px solid var(--vscode-button-border, transparent);
  background: transparent;
  color: var(--vscode-foreground, #ccc);
  border-radius: 999px;
  font-size: 11px;
  padding: 2px 8px;
}
.actions button { flex: 1; }
.empty {
  padding: 28px 12px;
  text-align: center;
  color: var(--vscode-descriptionForeground, #9d9d9d);
  border: 1px dashed var(--vscode-panel-border, #2b2b2b);
  border-radius: 10px;
}
@media (min-width: 560px) {
  .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .grid { grid-template-columns: 1fr 1fr; }
}
@keyframes lamp {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.72); }
}
@keyframes card-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.38); }
  50% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .card.waiting, .lamp { animation: none; }
}
`;

const DASHBOARD_SCRIPT = `
(function () {
  var vscodeApi = acquireVsCodeApi();
  var updatedAt = document.getElementById('updatedAt');
  var muteBtn = document.getElementById('muteBtn');
  var grid = document.getElementById('grid');
  var runningCount = document.getElementById('runningCount');
  var waitingCount = document.getElementById('waitingCount');
  var idleCount = document.getElementById('idleCount');
  var resourceTotal = document.getElementById('resourceTotal');
  var PLATFORM_COLOR = ${JSON.stringify(AGENT_COLOR)};
  var META = {
    running: { mark: '🟢', cls: 'running' },
    waiting_approval: { mark: '🟡', cls: 'waiting' },
    idle: { mark: '⚪', cls: 'idle' },
    offline: { mark: '⚫', cls: 'offline' }
  };

  document.getElementById('refreshBtn').addEventListener('click', function () {
    vscodeApi.postMessage({ command: 'refresh' });
  });
  document.getElementById('readAllBtn').addEventListener('click', function () {
    vscodeApi.postMessage({ command: 'markRead' });
  });
  muteBtn.addEventListener('click', function () {
    vscodeApi.postMessage({ command: 'toggleMute' });
  });
  grid.addEventListener('click', function (event) {
    var node = event.target;
    if (node && node.nodeType !== 1) node = node.parentElement;
    var button = node && node.closest ? node.closest('button[data-command]') : null;
    if (!button) return;
    vscodeApi.postMessage({
      command: button.getAttribute('data-command'),
      agentId: button.getAttribute('data-agent'),
      dialogId: button.getAttribute('data-dialog')
    });
  });
  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || msg.type !== 'snapshot' || !msg.payload) return;
    try { render(msg.payload); } catch (err) { console.error(err); }
  });

  function render(payload) {
    var summary = payload.summary || {};
    updatedAt.textContent = payload.updatedAt || '--:--:--';
    runningCount.textContent = String(summary.running || 0);
    waitingCount.textContent = String(summary.waiting || 0);
    idleCount.textContent = String(summary.idle || 0);
    resourceTotal.textContent = Number(summary.totalCpu || 0).toFixed(1) + '% · ' + String(summary.totalMemoryMB || 0) + ' MB';
    muteBtn.textContent = payload.isMuted ? '🔕 已静音' : '🔔 提醒已开启';
    muteBtn.setAttribute('aria-pressed', payload.isMuted ? 'true' : 'false');
    grid.textContent = '';
    var agents = payload.agents || [];
    if (!agents.length) {
      grid.appendChild(el('div', 'empty', '正在采集本地 Agent 状态…'));
      return;
    }
    agents.forEach(function (agent) { grid.appendChild(buildCard(agent)); });
  }

  function buildCard(agent) {
    var meta = META[agent.status] || META.offline;
    var card = el('article', 'card ' + meta.cls);
    var head = el('div', 'card-head');
    var titles = el('div', 'titles');
    var name = el('h2', 'name');
    var dot = el('i', 'src-dot');
    var platform = PLATFORM_COLOR[agent.id] || {};
    dot.style.background = /^#[0-9a-fA-F]{6}$/.test(platform.color || '') ? platform.color : 'transparent';
    dot.setAttribute('aria-hidden', 'true');
    name.appendChild(dot);
    name.appendChild(document.createTextNode(agent.displayName || 'Agent'));
    titles.appendChild(name);
    titles.appendChild(el('span', 'category', agent.category || ''));
    head.appendChild(titles);
    var badge = el('span', 'badge ' + meta.cls);
    var lamp = el('i', 'lamp');
    lamp.setAttribute('aria-hidden', 'true');
    badge.appendChild(lamp);
    badge.appendChild(document.createTextNode(meta.mark + ' ' + (agent.statusLabel || '')));
    head.appendChild(badge);
    card.appendChild(head);
    card.appendChild(el('p', 'metrics',
      'CPU: ' + Number(agent.cpuPercent || 0).toFixed(1) + '% | 内存: ' + String(agent.memoryMB || 0) +
      ' MB | 已运行: ' + (agent.uptime || '—') + ' | 活跃: ' + (agent.lastActiveText || '无记录')
    ));
    card.appendChild(el('pre', 'summary', agent.taskSummary || '暂无任务摘要'));
    var dialogs = buildDialogs(agent);
    if (dialogs) card.appendChild(dialogs);
    var actions = el('div', 'actions');
    actions.appendChild(actionButton('唤起窗口', 'focusApp', agent.id));
    actions.appendChild(actionButton('打开目录', 'openDir', agent.id));
    card.appendChild(actions);
    return card;
  }

  function buildDialogs(agent) {
    var dialogs = agent.dialogs || [];
    if (!dialogs.length) return null;
    var list = el('ul', 'dialogs');
    dialogs.forEach(function (dialog) {
      var board = dialog.board;
      if (board !== 'needs' && board !== 'running' && board !== 'unread' && board !== 'read') {
        if (dialog.status === 'waiting_approval') {
          board = 'needs';
        } else if (dialog.status === 'running') {
          board = 'running';
        } else if (dialog.seen) {
          board = 'read';
        } else {
          board = 'unread';
        }
      }
      var meta = META[dialog.status] || META.idle;
      var item = el('li', 'dialog ' + (board === 'unread' ? 'unread' : (board === 'read' ? 'read' : meta.cls)));
      var name = el('span', 'dialog-name');
      var title = el('b');
      title.style.display = 'flex';
      title.style.alignItems = 'center';
      title.style.gap = '6px';
      var platform = PLATFORM_COLOR[agent.id] || {};
      var source = /^#[0-9a-fA-F]{6}$/.test(platform.color || '') ? platform.color : '';
      if (source) {
        var mark = el('i', 'src-dot');
        mark.style.background = source;
        mark.setAttribute('aria-hidden', 'true');
        title.appendChild(mark);
      }
      var label = el('span', '', dialog.title || '未命名对话');
      label.style.minWidth = '0';
      label.style.overflow = 'hidden';
      label.style.textOverflow = 'ellipsis';
      label.style.whiteSpace = 'nowrap';
      title.appendChild(label);
      name.appendChild(title);
      if (dialog.detail) name.appendChild(el('span', 'dialog-detail', dialog.detail));
      item.appendChild(name);
      var label = board === 'unread' ? '跑完 · 未读' : (board === 'read' ? '已读' : (dialog.statusLabel || '空闲待命'));
      item.appendChild(el('span', 'dialog-side', label + ' · ' + (dialog.lastActiveText || '无记录')));
      if (board === 'unread' || board === 'running') {
        var ack = el('button', 'ack', '知道了');
        ack.type = 'button';
        ack.setAttribute('data-command', 'markRead');
        ack.setAttribute('data-agent', agent.id || '');
        ack.setAttribute('data-dialog', dialog.id || '');
        item.appendChild(ack);
      }
      list.appendChild(item);
    });
    return list;
  }

  function actionButton(label, command, agentId) {
    var button = el('button', 'ghost', label);
    button.type = 'button';
    button.setAttribute('data-command', command);
    button.setAttribute('data-agent', agentId || '');
    return button;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
})();
`;

export function getDashboardHtml(cspSource: string, nonce: string): string {
  const safeNonce = /^[A-Za-z0-9]+$/.test(nonce) ? nonce : 'agentpulse';
  const safeCsp = /^[\w\-.:/+]+$/.test(cspSource) ? cspSource : "'none'";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${safeCsp}; style-src 'nonce-${safeNonce}'; script-src 'nonce-${safeNonce}';" />
  <title>AgentPulse</title>
  <style nonce="${safeNonce}">${DASHBOARD_STYLE}</style>
</head>
<body>
  <div class="page">
  <header class="hero">
    <div>
      <div class="eyebrow">macOS local</div>
      <h1>AgentPulse 本地监控台</h1>
      <p class="updated">更新于 <span id="updatedAt">--:--:--</span></p>
    </div>
    <div class="toolbar">
      <button id="readAllBtn" class="ghost" type="button">全部已读</button>
      <button id="refreshBtn" class="primary" type="button">立即刷新</button>
      <button id="muteBtn" class="ghost" type="button" aria-pressed="false">🔔 提醒已开启</button>
    </div>
  </header>
  <section class="stats" aria-label="状态统计">
    <div class="stat running"><span>运行中</span><strong id="runningCount">0</strong></div>
    <div class="stat waiting"><span>待确认</span><strong id="waitingCount">0</strong></div>
    <div class="stat idle"><span>空闲</span><strong id="idleCount">0</strong></div>
    <div class="stat resource"><span>CPU / 内存</span><strong id="resourceTotal">0.0% · 0 MB</strong></div>
  </section>
  <section id="grid" class="grid">
    <div class="empty">正在采集本地 Agent 状态…</div>
  </section>
  </div>
  <script nonce="${safeNonce}">${DASHBOARD_SCRIPT}</script>
</body>
</html>`;
}
