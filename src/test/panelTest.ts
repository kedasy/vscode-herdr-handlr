// The sidebar webview's Usage section, rendered with a stub DOM: the bars, their numbers and colours,
// and the tooltips (which replace the browser's own `title` tooltips).
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

const panelJs = fs.readFileSync(path.join(__dirname, '..', '..', 'media', 'panel.js'), 'utf8');

// The sidebar's script must parse: a syntax error would leave the webview blank.
assert.doesNotThrow(() => new vm.Script(panelJs), 'media/panel.js does not parse');

/** A stub element: enough for the tooltip code (attributes, a box, a parent). */
function stubEl(attrs: Record<string, any> = {}): any {
  const el: any = {
    className: '',
    innerHTML: '',
    style: {},
    textContent: '',
    attrs,
    dataset: {},
    setAttribute(name: string, value: string) {
      el.attrs[name] = value;
    },
    getAttribute(name: string) {
      return el.attrs[name] ?? null;
    },
    removeAttribute(name: string) {
      delete el.attrs[name];
    },
    appendChild() {},
    getBoundingClientRect: () => ({ width: 120, height: 60 }),
    contains: () => false,
  };
  return el;
}

/** The stub DOM the panel runs in, so a test can fire events at it. */
function harness(state: any, saved: any = {}) {
  let html = '';
  /** The elements the panel walked when it turned the titles into tooltips. */
  let titled: any[] = [];
  const app: any = {
    set innerHTML(v: string) {
      html = v;
      titled = [];
    },
    get innerHTML() {
      return html;
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
  };
  const listeners: Record<string, ((e: any) => void)[]> = {};
  /** The timers the panel set, so a test can see how fast a tooltip is meant to appear. */
  const timers: { fn: () => void; delay: number }[] = [];
  /** The ticker the panel set (it refreshes the countdowns). */
  const intervals: { fn: () => void; delay: number }[] = [];
  /** The nodes the ticker keeps current: the countdowns in the sidebar and in a tooltip. */
  const untilNodes: any[] = [];
  /** The elements the panel created (its tooltip box). */
  const created: any[] = [];
  /** What the pointer is over: the stub's stand-in for document.elementFromPoint. */
  let hover: any = null;
  const body = stubEl();
  body.appendChild = (node: any) => node;
  const sandbox: any = {
    console,
    Date,
    Math,
    JSON,
    setInterval: (fn: () => void, delay: number) => {
      intervals.push({ fn, delay });
      return intervals.length;
    },
    clearInterval: () => {},
    setTimeout: (fn: () => void, delay: number) => {
      timers.push({ fn, delay });
      return timers.length;
    },
    clearTimeout: () => {},
    acquireVsCodeApi: () => ({ getState: () => saved, setState: () => {}, postMessage: () => {} }),
    document: {
      getElementById: (id: string) => (id === 'app' ? app : null),
      createElement: () => {
        const el = stubEl();
        created.push(el);
        return el;
      },
      body,
      elementFromPoint: () => hover,
      querySelectorAll: (sel: string) => (sel === '[data-until]' ? untilNodes : []),
      addEventListener: (type: string, fn: any) => {
        (listeners[type] ??= []).push(fn);
      },
    },
    window: {
      innerWidth: 300,
      innerHeight: 800,
      addEventListener: (type: string, fn: any) => {
        (listeners[type] ??= []).push(fn);
      },
    },
    CSS: { escape: (s: string) => s },
  };
  vm.createContext(sandbox);
  vm.runInContext(panelJs, sandbox);
  // The panel walks the tree after each render; the stub hands it the titled elements.
  const walk = () => {
    if (!titled.length) titled = parseTitled(html);
    return titled;
  };
  app.querySelectorAll = (sel: string) => (sel === '[title]' ? walk() : []);
  for (const fn of listeners['message'] ?? []) fn({ data: { type: 'state', state } });
  return { html: () => html, listeners, timers, intervals, untilNodes, created, titled: walk, hover: (el: any) => (hover = el) };
}

/** The elements in the rendered HTML that carry a title, as stubs the tooltip pass can walk. */
function parseTitled(html: string): any[] {
  const out: any[] = [];
  const tag = /<([a-zA-Z][\w-]*)((?:\s+[^<>]*?)?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(html))) {
    const attrs: Record<string, string> = {};
    const attr = /([\w:.-]+)="([^"]*)"/g;
    let a: RegExpExecArray | null;
    while ((a = attr.exec(m[2]))) attrs[a[1]] = decode(a[2]);
    if (attrs.title === undefined) continue;
    const el = stubEl(attrs);
    el.textContent = innerText(html, tag.lastIndex, m[1]);
    out.push(el);
  }
  return out;
}

/** The text inside an element, found by counting its tags. */
function innerText(html: string, from: number, tag: string): string {
  const re = new RegExp(`<${tag}\\b|</${tag}\\s*>`, 'g');
  re.lastIndex = from;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('</')) {
      depth--;
      if (depth === 0) return decode(html.slice(from, m.index).replace(/<[^>]*>/g, '')).trim();
    } else {
      depth++;
    }
  }
  return '';
}

/** Runs media/panel.js with a stub DOM and returns the HTML it renders for a state. */
function render(state: any, saved: any = {}): string {
  return harness(state, saved).html();
}

/** A state with one provider: 88% used in the 5-hour window, 12% in the weekly one. */
const state = (usageDisplay?: string) => ({
  connected: true,
  connection: { kind: 'connected', expectedProtocol: 22 },
  showShells: false,
  totals: { idle: 0, working: 0, blocked: 0, done: 0, unknown: 0, agents: 1, shells: 0 },
  attention: [],
  spaces: [],
  usage: [
    {
      id: 'mcode',
      name: 'MiniMax',
      live: true,
      windows: [
        { label: '5h', usedPercent: 88 },
        { label: '7d', usedPercent: 12 },
      ],
    },
  ],
  ...(usageDisplay ? { usageDisplay } : {}),
});

const meter = (html: string, label: string) => {
  const at = html.indexOf(`<span class="ml">${label}</span>`);
  assert.ok(at >= 0, `no ${label} meter in the output`);
  // The meter's own div (with its colour class) starts a little before the label.
  const start = html.lastIndexOf('<div class="meter', at);
  return html.slice(start, html.indexOf('</div>', at));
};

/** The value of an attribute in the rendered HTML (the first one). */
function attrValue(html: string, attr: string): string {
  const needle = `${attr}="`;
  const at = html.indexOf(needle);
  assert.ok(at >= 0, `no ${attr} in the output`);
  const start = at + needle.length;
  const end = html.indexOf('"', start);
  return decode(html.slice(start, end));
}

/** The tooltip of the entry carrying a given `data-tip-key`. */
function tipForKey(html: string, key: string): string {
  const at = html.indexOf(`data-tip-key="${key}"`);
  assert.ok(at >= 0, `no entry with the key ${key}`);
  const tag = html.slice(html.lastIndexOf('<', at), html.indexOf('>', at));
  const m = /data-tip="([^"]*)"/.exec(tag);
  assert.ok(m, `the entry ${key} has no tooltip`);
  return decode(m![1]);
}

/** The entities the panel escapes in an attribute value. */
function decode(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** A state with a space, an agent and a shell: the sidebar's own titles. */
const spacesState = {
  connected: true,
  connection: { kind: 'connected', expectedProtocol: 22 },
  showShells: true,
  totals: { idle: 0, working: 1, blocked: 0, done: 0, unknown: 0, agents: 1, shells: 1 },
  attention: [],
  usage: [],
  spaces: [
    {
      id: 'w1',
      label: 'my-app',
      path: '/Users/kelly/code/my-app',
      status: 'working',
      focused: true,
      mounted: true,
      counts: { blocked: 0, done: 0, working: 1, idle: 0, unknown: 0 },
      tokens: [],
      git: {
        branch: 'main',
        lastCommit: { at: Date.now() - 3600e3, subject: 'Fix the thing' },
        ahead: 0,
        behind: 0,
        upstream: 'origin/main',
        detached: false,
        changes: { conflicts: 0, staged: 1, modified: 2, untracked: 0 },
      },
      agents: [
        {
          id: 'w1:p1',
          spaceId: 'w1',
          name: 'Claude',
          agentKind: 'claude',
          status: 'working',
          since: Date.now() - 60000,
          headline: 'Fixing the thing',
          detail: '',
          preview: [],
          chips: [],
          focused: true,
          attached: false,
        },
      ],
      shells: [
        {
          id: 'w1:p2',
          spaceId: 'w1',
          name: 'zsh',
          status: 'unknown',
          since: 0,
          headline: '',
          detail: '',
          preview: [],
          chips: [],
          focused: false,
          attached: false,
          shell: { state: 'prompt', command: 'npm test', typed: '', output: [], changedAt: 0, failed: false },
        },
      ],
    },
  ],
};

const html = render(state());
const five = meter(html, '5h');
const week = meter(html, '7d');
assert.ok(five.includes('lvl-high'), 'the 5-hour window is nearly used up: red');
assert.ok(five.includes('>12%<'), 'what is left of the 5-hour window is shown');
assert.ok(five.includes('data-pct="12"'), 'the bar shows what is left');
assert.ok(week.includes('lvl-ok'), 'the weekly window has plenty left: blue');
assert.ok(week.includes('>88%<'), 'what is left of the weekly window is shown');
console.log('✓ usage bars show what is left (default)');

const usedHtml = render(state('used'));
const usedFive = meter(usedHtml, '5h');
const usedWeek = meter(usedHtml, '7d');
assert.ok(usedFive.includes('>88%<'), 'the share used is shown');
assert.ok(usedFive.includes('lvl-high'), 'the colour follows the share used');
assert.ok(usedWeek.includes('lvl-ok'), 'the colour follows the share used');
assert.ok(usedFive.includes('lvl-high') && usedWeek.includes('lvl-ok'), 'the same colours in both modes');
assert.ok(five.includes('lvl-high') && week.includes('lvl-ok'), 'the same colours as when showing what is left');
console.log('✓ usage bars show the share used, with the same colours');

// The tooltips: the wording follows the setting, and they hold both numbers.
const fiveTip = attrValue(html, 'data-tip');
assert.ok(fiveTip.includes('12% left'), 'the tooltip says what is left');
assert.ok(fiveTip.includes('88% used'), 'the tooltip also says how much is used');
assert.ok(fiveTip.includes('5h window'), 'the tooltip names the window');
const usedTip = attrValue(usedHtml, 'data-tip');
assert.ok(usedTip.includes('88% used'), 'the tooltip says how much is used');
assert.ok(usedTip.includes('12% left'), 'the tooltip also says what is left');
console.log('✓ the tooltips say what is left or used, following the setting');

// The reset is a countdown, not a date and time: the same wording as the reset symbol next to the bar.
const withReset = render({
  ...state(),
  usage: [
    {
      id: 'mcode',
      name: 'MiniMax',
      live: true,
      windows: [{ label: '5h', usedPercent: 88, resetsAt: Date.now() + 103 * 60000 }],
    },
  ],
});
const resetTip = attrValue(withReset, 'data-tip');
assert.ok(resetTip.includes('resets in'), 'the tooltip says when the window resets');
assert.ok(resetTip.includes('1h 43m'), 'the tooltip counts the time down in hours and minutes');
assert.ok(!/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(resetTip), 'the tooltip has no date and time');
assert.ok(resetTip.includes('<span class="t" data-until='), 'the countdown is live markup, not escaped text');
assert.ok(!resetTip.includes('&lt;span'), 'the tooltip shows no raw html');
console.log('✓ the tooltip counts down to the reset, instead of naming the date');

// The box the tooltip is drawn in gets that markup, so it shows the countdown and not its html.
const h4 = harness(state());
const anchor4 = stubEl({ 'data-tip': resetTip });
for (const fn of h4.listeners['mouseover'] ?? [])
  fn({ target: { closest: (sel: string) => (sel === '[data-tip]' ? anchor4 : null) }, clientX: 10, clientY: 20 });
h4.timers[h4.timers.length - 1].fn();
assert.equal(h4.created.length, 1, 'the panel made a tooltip box');
assert.ok(h4.created[0].innerHTML.includes('<span class="t" data-until='), 'the box holds the live countdown');
assert.ok(!h4.created[0].innerHTML.includes('&lt;span'), 'the box shows no raw html');
console.log('✓ the tooltip box shows the countdown, not its html');

// The countdown keeps running while the tooltip is up: the ticker refreshes it.
const ticking = harness(state());
assert.equal(ticking.intervals.length, 1, 'the sidebar ticks');
const countdown = stubEl();
countdown.dataset.until = String(Date.now() + 60000);
ticking.untilNodes.push(countdown);
ticking.intervals[0].fn();
assert.equal(countdown.textContent, '1m', 'the countdown is refreshed');
console.log('✓ the countdown in a tooltip keeps ticking');

// The provider's own tooltip (hovering its name) has every window in it.
const nameTip = tipForKey(html, 'usage:mcode');
assert.ok(nameTip.includes('MiniMax'), 'the tooltip names the provider');
assert.ok(nameTip.includes('5h window'), 'the tooltip lists the 5-hour window');
assert.ok(nameTip.includes('7d window'), 'the tooltip lists the weekly window');
assert.ok(nameTip.includes('fetched from the provider just now'), 'the tooltip says where the numbers came from');
console.log('✓ hovering a provider lists all of its windows');

// The folded summary (the minimized usage chips) says the same, not just the name.
const folded = render(state(), { usageOpen: false });
assert.ok(folded.includes('class="usum lvl-high"'), 'the folded summary is there');
const chipTip = tipForKey(folded, 'usage:mcode');
assert.ok(chipTip.includes('5h window'), 'the folded chip spells the numbers out');
assert.ok(chipTip.includes('12% left'), 'the folded chip says what is left');
assert.ok(!folded.includes('title="MiniMax"'), 'the slow native tooltip is gone');
console.log('✓ the minimized usage chips have the same tooltip');

// The tooltip shows up after a pause, so it doesn't flash up while the pointer moves about.
const h = harness(state());
const anchor = stubEl({ 'data-tip': '<div class="tip-title">MiniMax</div>', 'data-tip-key': 'usage:mcode' });
for (const fn of h.listeners['mouseover'] ?? [])
  fn({ target: { closest: (sel: string) => (sel === '[data-tip]' ? anchor : null) }, clientX: 10, clientY: 20 });
assert.equal(h.timers.length, 1, 'the tooltip is scheduled');
assert.equal(h.timers[0].delay, 1500, 'the tooltip waits a second and a half');
h.timers[0].fn(); // the delay is over: the box shows up
assert.equal(h.created.length, 1, 'the panel made a tooltip box');
assert.equal(h.created[0].style.display, 'block', 'the box is visible');
assert.ok(h.created[0].innerHTML.includes('MiniMax'), 'the box holds the tooltip');
console.log(`✓ the tooltip appears after ${h.timers[0].delay}ms`);

// A re-render while the tooltip is still waiting (the sidebar re-renders every few seconds):
// it keeps its place, and the wait isn't started over.
const h2 = harness(state());
const twin = stubEl({ 'data-tip': '<div class="tip-title">MiniMax</div>' });
twin.closest = () => twin; // the element under the pointer, after the re-render
h2.hover(twin);
for (const fn of h2.listeners['mouseover'] ?? [])
  fn({ target: { closest: (sel: string) => (sel === '[data-tip]' ? anchor : null) }, clientX: 10, clientY: 20 });
assert.equal(h2.timers.length, 1, 'the tooltip is scheduled');
for (const fn of h2.listeners['message'] ?? []) fn({ data: { type: 'state', state: state() } });
assert.ok(h2.timers.length >= 2, 'the pending tooltip is re-scheduled, not dropped');
assert.ok(h2.timers[h2.timers.length - 1].delay <= 1500, 'the wait is not started over');
h2.timers[h2.timers.length - 1].fn();
assert.equal(h2.created.length, 1, 'the panel made a tooltip box');
assert.equal(h2.created[0].style.display, 'block', 'the box is visible after the re-render');
console.log('✓ a re-render while the tooltip waits keeps it on course');

// Every title in the sidebar becomes the sidebar's own tooltip: the browser's take a second or more.
const withSpaces = harness(spacesState);
const titled = withSpaces.titled();
assert.ok(titled.length >= 8, `the sidebar has titles to convert (${titled.length})`);
for (const el of titled) {
  assert.equal(el.getAttribute('title'), null, 'the slow native tooltip is gone');
  assert.ok(el.getAttribute('data-tip'), 'the element has the sidebar tooltip');
}
const expander = titled.find((el) => el.attrs['class']?.includes('expander'));
assert.equal(expander.getAttribute('aria-label'), 'Show details', 'an icon button keeps its name');
const row = titled.find((el) => el.attrs['class']?.includes('row agent'));
assert.ok(!row.getAttribute('aria-label'), 'a row with text of its own keeps it');
assert.ok(row.getAttribute('data-tip').includes('Click to open it'), 'the row tooltip keeps its hint');
assert.ok(row.getAttribute('data-tip').includes('tip-s'), 'a two-line title becomes two lines');
console.log('✓ every title in the sidebar is the sidebar\'s own tooltip');

// A provider that couldn't be reached keeps its place in the list and says why.
const broken = render({
  ...state(),
  usage: [{ id: 'mcode', name: 'MiniMax', windows: [], error: 'MiniMax rejected the CLI\'s access token (it may have expired)' }],
});
assert.ok(broken.includes('MiniMax'), 'the provider is still listed');
assert.ok(broken.includes('rejected the CLI'), 'the reason is shown');
console.log('✓ a provider that could not be reached stays in the list, with the reason');

console.log('\npanel tests passed');
