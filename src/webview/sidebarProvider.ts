import { randomBytes } from 'crypto';
import * as vscode from 'vscode';
import { AgentId, DashboardPayload, isAgentId } from '../types';
import { getDashboardHtml } from './dashboardHtml';

export interface DashboardActions {
  refresh: () => void;
  toggleMute: () => void;
  focusApp: (agentId: AgentId) => void;
  openDir: (agentId: AgentId) => void;
  markRead: (ids: string[]) => void;
}

const PANEL_TITLE = 'AgentPulse 监控看板';

export class SidebarProvider {
  private panel?: vscode.WebviewPanel;
  private latest?: DashboardPayload;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly actions: DashboardActions
  ) {}

  async open(): Promise<void> {
    if (this.panel) {
      this.panel.reveal(this.panel.viewColumn, false);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'agentPulse.dashboard',
      PANEL_TITLE,
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri],
      }
    );
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.svg');
    panel.webview.html = getDashboardHtml(panel.webview.cspSource, randomBytes(16).toString('hex'));
    const subscription = panel.webview.onDidReceiveMessage((message: unknown) => {
      this.route(message);
    });
    panel.onDidDispose(() => {
      subscription.dispose();
      if (this.panel === panel) {
        this.panel = undefined;
      }
    });
    if (this.latest) {
      void panel.webview.postMessage({ type: 'snapshot', payload: this.latest });
    }
    await moveDashboardToOwnWindow(panel);
  }

  update(payload: DashboardPayload): void {
    this.latest = payload;
    if (this.panel) {
      void this.panel.webview.postMessage({ type: 'snapshot', payload });
    }
  }

  private route(message: unknown): void {
    if (!message || typeof message !== 'object') {
      return;
    }
    const command = (message as { command?: unknown }).command;
    const agentId = (message as { agentId?: unknown }).agentId;
    const dialogId = (message as { dialogId?: unknown }).dialogId;
    if (command === 'refresh') {
      this.actions.refresh();
      return;
    }
    if (command === 'toggleMute') {
      this.actions.toggleMute();
      return;
    }
    if (command === 'markRead') {
      if (isAgentId(agentId) && typeof dialogId === 'string' && dialogId.length > 0) {
        this.actions.markRead([`${agentId}:${dialogId}`]);
      } else {
        this.actions.markRead([]);
      }
      return;
    }
    if ((command === 'focusApp' || command === 'openDir') && isAgentId(agentId)) {
      if (command === 'focusApp') {
        this.actions.focusApp(agentId);
      } else {
        this.actions.openDir(agentId);
      }
    }
  }
}

async function moveDashboardToOwnWindow(panel: vscode.WebviewPanel): Promise<void> {
  await delay(80);
  if (!panel.active) {
    panel.reveal(vscode.ViewColumn.Active, false);
    await delay(120);
  }
  if (!panel.active) {
    void vscode.window.showInformationMessage('监控看板已在当前窗口打开。这个布局没能把它拆成独立窗口。');
    return;
  }
  try {
    await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
  } catch (error) {
    console.error('[AgentPulse] 独立窗口打开失败', error);
    void vscode.window.showWarningMessage('监控看板已打开，但没能移到独立窗口。');
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
