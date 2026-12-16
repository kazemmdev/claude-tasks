// The page of the Sessions view. It gets cards (see Card in src/model.ts) and sends back
// { type, id, path }. Text from a session is only ever set as text, never as HTML.
const vscode = acquireVsCodeApi();
const main = document.getElementById('main');
const dialog = document.getElementById('details');
const overviewDialog = document.getElementById('overview');

const paths = {
  add: 'M8 3v10M3 8h10',
  terminal: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8.5 10h3',
  diff: 'M8 2v6M5 5h6M5 12h6',
  chart: 'M2.5 2.5v11h11M5.5 11V8M8.5 11V5M11.5 11V7',
  info: 'M8 7v4M8 4.8v.2M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z',
  folder: 'M2 4h4l1.5 1.5H14V13H2z',
  external: 'M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4',
  stop: 'M4 4h8v8H4z',
  close: 'M4 4l8 8M12 4l-8 8',
  branch: 'M5 5v6M5 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5 14a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 6.5c0 2.5-6 1.5-6 4',
};

let content = {};
let pending = false;
let pressed = false;
let openId = vscode.getState()?.openId;
let drawnDetails = '';
let overviewTimer;
let drawnOverview = '';
const drawn = new Map(); // session id -> { json, element }

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === 'onclick') element.addEventListener('click', value);
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter((c) => c !== undefined && c !== false && c !== ''));
  return element;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}

const send = (type, id, path) => vscode.postMessage({ type, id, path });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function button(label, iconName, onclick, props = {}) {
  return h('button', { type: 'button', 'data-key': label, onclick, ...props }, icon(iconName), h('span', {}, label));
}

const pill = (card) => h('span', { class: 'pill' }, h('span', { class: 'dot' }), h('span', {}, card.stateText));

const lines = (item) => [
  item.added > 0 && h('span', { class: 'added' }, `+${item.added}`),
  item.removed > 0 && h('span', { class: 'removed' }, `−${item.removed}`),
];

function gitLines(git) {
  const sync = [git.ahead && `↑${git.ahead}`, git.behind && `↓${git.behind}`].filter(Boolean).join(' ');
  const title = [git.ahead && `${git.ahead} to push`, git.behind && `${git.behind} to pull`].filter(Boolean).join(', ');
  return [
    h('div', { class: 'line' }, icon('branch'),
      h('span', { class: 'clip', title: git.branch }, git.branch ?? 'no branch'),
      sync && h('span', { class: 'sync', title }, sync)),
    h('div', { class: 'line wrap' }, icon('diff'),
      h('span', {}, git.fileCount ? `${plural(git.fileCount, 'file')} changed` : 'No uncommitted changes'),
      lines(git),
      git.commits.length > 0 && h('span', { class: 'muted' }, `· ${plural(git.commits.length, 'commit')}`)),
  ];
}

function meter(context) {
  if (context.percent === undefined) return undefined;
  const bar = h('span', { class: context.percent >= 80 ? 'bar high' : 'bar' });
  bar.style.width = `${context.percent}%`;
  return h('div', { class: 'meter', 'aria-hidden': 'true' }, bar);
}

function cardElement(card) {
  const changes = card.git?.fileCount ?? 0;
  return h('li', { class: `card ${card.state}`, 'data-id': card.id },
    h('div', { class: 'head' },
      // Its click area covers the card; the buttons sit above it.
      h('button', { type: 'button', class: 'title', 'data-key': 'title', title: `Open the terminal of ${card.title}`, onclick: () => send('open', card.id) }, card.title),
      card.background && h('span', { class: 'tag' }, 'background')),
    pill(card),
    card.git && h('div', { class: 'git' }, gitLines(card.git)),
    (card.context || card.tokens) && h('div', { class: 'numbers' },
      card.context && h('span', {}, 'Context ', h('b', {}, card.context.text)),
      card.tokens && h('span', {}, 'Tokens ', h('b', {}, card.tokens.total))),
    card.context && meter(card.context),
    h('div', { class: 'actions' },
      button('Terminal', 'terminal', () => send('open', card.id), { class: card.state === 'needsYou' ? 'primary' : undefined }),
      button('Changes', 'diff', () => send('changes', card.id), { disabled: card.git !== undefined && !changes }),
      h('button', { type: 'button', class: 'more', 'data-key': 'Details', 'aria-label': 'Details', title: 'Details', 'aria-haspopup': 'dialog', onclick: () => openDetails(card.id) }, icon('info'))));
}

function detailsContent(card) {
  const { git, tokens } = card;
  const act = (type) => () => send(type, card.id);
  return [
    h('div', { class: 'head' },
      h('h2', { id: 'details-title' }, card.title),
      h('button', { type: 'button', class: 'icon', 'data-key': 'close', 'aria-label': 'Close details', title: 'Close', onclick: () => dialog.close() }, icon('close'))),
    pill(card),
    h('div', { class: 'actions' },
      button('Terminal', 'terminal', act('open'), { class: 'primary' }),
      button('Folder', 'folder', act('folder')),
      git?.onGithub && button('GitHub', 'external', act('github'), { title: 'Open the pushed branch in your browser' }),
      button('Stop', 'stop', act('stop'), { class: 'danger' })),
    git && h('section', {},
      h('h3', {}, 'Git'),
      h('div', { class: 'git' }, gitLines(git)),
      git.fileCount > 0 && button('Open all changes', 'diff', act('changes'), { class: 'wide' }),
      git.files.length > 0 && h('ul', { class: 'files' }, git.files.map((file) => {
        const slash = file.path.lastIndexOf('/') + 1;
        return h('li', {}, h('button', { type: 'button', 'data-key': `file:${file.path}`, title: `${file.path} (${file.kind})`, onclick: () => send('changes', card.id, file.path) },
          h('span', { class: `kind ${file.kind}`, 'aria-label': file.kind }, file.kind[0].toUpperCase()),
          h('span', { class: 'clip' }, file.path.slice(slash), ' ', h('span', { class: 'muted' }, file.path.slice(0, slash))),
          lines(file)));
      })),
      git.fileCount > git.files.length && h('p', { class: 'muted' }, `and ${git.fileCount - git.files.length} more`)),
    git?.commits.length > 0 && h('section', {},
      h('h3', {}, 'Commits on this branch'),
      h('ul', { class: 'commits' }, git.commits.map((c) => h('li', {}, h('code', {}, c.hash), h('span', {}, c.subject))))),
    tokens && h('section', { class: 'tokens' },
      h('h3', {}, 'Tokens'),
      h('table', {},
        h('thead', {}, h('tr', {}, ['', 'New input', 'Output', 'Cached'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, tokens.rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.name), h('td', {}, r.input), h('td', {}, r.output), h('td', {}, r.cached))))),
      h('p', { class: 'muted' }, `${tokens.total} without cached input${card.context ? ` · context ${card.context.text}` : ''}`)),
    h('section', {},
      h('h3', {}, 'Session'),
      card.model && h('p', {}, card.model),
      h('p', { class: 'path' }, card.folder)),
  ];
}

function openDetails(id) {
  openId = id;
  vscode.setState({ openId });
  drawDetails();
}

dialog.addEventListener('close', () => {
  const id = openId;
  openId = undefined;
  drawnDetails = '';
  vscode.setState({});
  drawn.get(id)?.element.querySelector('[data-key="Details"]')?.focus();
});
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close(); // the backdrop
});

/** Rows of a name, a bar and its value. One measure, so one color and no legend. */
function bars(items) {
  return h('ul', { class: 'bars' }, items.map((item) => {
    const bar = h('span', { class: 'bar' });
    bar.style.width = `${item.percent}%`;
    return h('li', { title: `${item.name}: ${item.total} tokens` },
      h('span', { class: 'clip' }, item.name),
      h('span', { class: 'track', 'aria-hidden': 'true' }, bar),
      h('b', {}, item.total));
  }));
}

function overviewContent(overview) {
  return [
    h('div', { class: 'head' },
      h('h2', { id: 'overview-title' }, 'Overview'),
      h('button', { type: 'button', class: 'icon', 'data-key': 'close', 'aria-label': 'Close overview', title: 'Close', onclick: () => overviewDialog.close() }, icon('close'))),
    h('p', { class: 'muted' }, 'All projects on this computer'),
    !overview && h('p', { class: 'empty', role: 'status' }, 'Reading usage…'),
    overview && h('section', {},
      h('h3', {}, 'Sessions'),
      overview.states.length
        ? h('div', { class: 'states' }, overview.states.map((s) => h('span', { class: `pill ${s.state}` }, h('span', { class: 'dot' }), h('span', {}, `${s.count} ${s.text}`))))
        : h('p', { class: 'muted' }, 'No Claude session is running.')),
    overview && h('section', { class: 'tokens' },
      h('h3', {}, 'Tokens'),
      h('table', {},
        h('thead', {}, h('tr', {}, ['', 'Total', 'New input', 'Output', 'Cached'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, overview.periods.map((p) => h('tr', {}, h('th', { scope: 'row' }, p.name), h('td', {}, h('b', {}, p.total)), h('td', {}, p.input), h('td', {}, p.output), h('td', {}, p.cached))))),
      h('p', { class: 'muted' }, 'Totals leave out cached input.')),
    overview && h('section', {}, h('h3', {}, 'Last 7 days'), bars(overview.days)),
    overview?.models.length > 0 && h('section', {}, h('h3', {}, 'Models, last 30 days'), bars(overview.models)),
  ];
}

function drawOverview() {
  const json = JSON.stringify(content.overview) ?? 'reading';
  if (json === drawnOverview) return;
  drawnOverview = json;
  const top = overviewDialog.scrollTop;
  keepFocus(overviewDialog, () => overviewDialog.replaceChildren(h('div', { class: 'sheet' }, overviewContent(content.overview).filter(Boolean))));
  overviewDialog.scrollTop = top;
}

function openOverview() {
  drawOverview(); // first, so the focus goes to a button in it
  overviewDialog.showModal();
  send('overview');
  overviewTimer = setInterval(() => send('overview'), 10_000);
}

overviewDialog.addEventListener('close', () => clearInterval(overviewTimer));
overviewDialog.addEventListener('click', (event) => {
  if (event.target === overviewDialog) overviewDialog.close(); // the backdrop
});

/** Runs a redraw and puts the focus back on the control that had it. */
function keepFocus(root, redraw) {
  const active = root.contains(document.activeElement) ? document.activeElement : undefined;
  const key = active?.dataset.key;
  const id = active?.closest('[data-id]')?.dataset.id;
  redraw();
  if (!key || active.isConnected && document.activeElement === active) return;
  const scope = id ? [...root.querySelectorAll('[data-id]')].find((e) => e.dataset.id === id) : root;
  [...(scope?.querySelectorAll('[data-key]') ?? [])].find((e) => e.dataset.key === key)?.focus({ preventScroll: true });
}

function drawDetails() {
  const card = content.cards?.find((c) => c.id === openId);
  if (!card) {
    if (dialog.open) dialog.close();
    return;
  }
  const json = JSON.stringify(card);
  if (json !== drawnDetails) {
    drawnDetails = json;
    const top = dialog.scrollTop;
    dialog.className = card.state;
    keepFocus(dialog, () => dialog.replaceChildren(h('div', { class: 'sheet' }, detailsContent(card).filter(Boolean))));
    dialog.scrollTop = top;
  }
  if (!dialog.open) dialog.showModal();
}

const newButton = button('New session', 'add', () => send('new'), { class: 'primary' });
const toolbar = h('div', { class: 'toolbar' }, newButton,
  h('button', { type: 'button', 'aria-label': 'Overview', title: 'Overview: sessions and usage', 'aria-haspopup': 'dialog', onclick: openOverview }, icon('chart')));
const list = h('ul', { class: 'cards' });

function draw() {
  const { cards, message } = content;
  if (message || !cards) {
    drawn.clear();
    main.replaceChildren(h('p', { class: 'empty', role: 'status' }, message ?? 'Reading sessions…'));
  } else {
    const ids = new Set(cards.map((c) => c.id));
    for (const id of drawn.keys()) if (!ids.has(id)) drawn.delete(id);
    const elements = cards.map((card) => {
      const json = JSON.stringify(card);
      const old = drawn.get(card.id);
      if (old?.json === json) return old.element;
      const element = cardElement(card);
      drawn.set(card.id, { json, element });
      return element;
    });
    if (elements.length !== list.children.length || elements.some((e, i) => e !== list.children[i])) {
      keepFocus(list, () => list.replaceChildren(...elements));
    }
    const body = cards.length ? list : h('div', { class: 'empty' },
      h('p', {}, content.showAll ? 'No Claude session is running.' : 'No Claude session is running in this project.'),
      h('p', { class: 'muted' }, 'Start one for each task. They work side by side.'));
    if (main.firstChild !== toolbar) main.replaceChildren(toolbar, body);
    else if (main.lastChild !== body) main.lastChild.replaceWith(body);
  }
  drawDetails();
  if (overviewDialog.open) drawOverview();
}

// A redraw between press and release would swallow the click, so it waits.
addEventListener('pointerdown', () => (pressed = true), true);
for (const name of ['pointerup', 'pointercancel', 'blur']) {
  addEventListener(name, () => setTimeout(() => {
    pressed = false;
    if (pending) draw();
    pending = false;
  }), true);
}
addEventListener('message', (event) => {
  content = event.data;
  if (pressed) pending = true;
  else draw();
});

draw();
send('ready');
