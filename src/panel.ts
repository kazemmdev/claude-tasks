// The Sessions view: a webview with one card per session. The page itself is
// media/panel.js and media/panel.css; it draws what update() sends and reports clicks.
import * as vscode from 'vscode';
import type { Card, Overview } from './model';

export interface Action {
  type: 'new' | 'overview' | 'open' | 'changes' | 'folder' | 'github' | 'stop';
  id?: string;
  path?: string;
}

interface Content {
  /** Undefined until the first read. */
  cards?: Card[];
  showAll?: boolean;
  /** Undefined until the overview is opened. */
  overview?: Overview;
  /** Why there is nothing to show. */
  message?: string;
}

export class SessionsView implements vscode.WebviewViewProvider {
  ready = false;
  private view?: vscode.WebviewView;
  private content: Content = {};
  private shown = '';
  private badge?: vscode.ViewBadge;

  constructor(
    private readonly extension: vscode.Uri,
    private readonly onAction: (action: Action) => void,
    private readonly onVisible: () => void,
  ) {}

  get visible(): boolean {
    return this.view?.visible ?? false;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.extension, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.onDidReceiveMessage((message) => {
      if (message?.type === 'ready') {
        this.ready = true;
        this.shown = '';
        this.send();
      } else {
        this.onAction(message);
      }
    });
    view.onDidChangeVisibility(() => {
      if (view.visible) this.onVisible();
    });
    view.onDidDispose(() => {
      if (this.view !== view) return;
      this.view = undefined;
      this.ready = false;
    });
    view.webview.html = this.html(view.webview, media);
    this.decorate();
    this.onVisible();
  }

  update(content: Content): void {
    this.content = { ...this.content, ...content };
    this.decorate();
    this.send();
  }

  setBadge(badge?: vscode.ViewBadge): void {
    this.badge = badge;
    this.decorate();
  }

  private decorate(): void {
    if (!this.view) return;
    this.view.description = this.content.showAll ? 'all projects' : undefined;
    this.view.badge = this.badge;
  }

  private send(): void {
    if (!this.view || !this.ready) return;
    const now = JSON.stringify(this.content);
    if (now === this.shown) return;
    this.shown = now;
    void this.view.webview.postMessage(this.content);
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource}">
<link rel="stylesheet" href="${file('panel.css')}">
<title>Sessions</title>
</head>
<body>
<main id="main"></main>
<dialog id="details" aria-labelledby="details-title"></dialog>
<dialog id="overview" aria-labelledby="overview-title"></dialog>
<script src="${file('panel.js')}"></script>
</body>
</html>`;
  }
}
