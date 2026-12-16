'use strict';
// A board can have more pages than the home page: the page model, its checks and its helpers.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../shared/layout.ts');

const P = (type, id, props = {}) => ({ type, props: { id, ...props } });
const page = (...content) => ({ root: { props: {} }, content });
const types = (p) => { const out = []; L.walk(p.content, (n) => out.push(n.type)); return out; };

test('a saved one-page board is a site with only its home page', () => {
  const site = L.sanitize({ v: 3, page: page(P('Heading', 'h', { text: 'Hello' })) });
  assert.equal(site.v, 4);
  assert.deepEqual(site.pages, []);
  assert.deepEqual(site.home, { name: 'Home', icon: 'home' });
  assert.deepEqual(L.allPages(site).map((p) => [p.id, p.slug, p.name]), [['home', '', 'Home']]);
  assert.ok(types(site.page).includes('Heading'));
});

test('other pages get a name, an icon and an address made from the name, each address used once', () => {
  const site = L.sanitize({ page: page(), pages: [
    { id: 'reviews', name: 'Reviews & MRs', icon: 'list', page: page() },
    { id: 'reviews2', name: 'Reviews & MRs', page: page() },
    { id: 'x', name: '', slug: 'Team Notes!', icon: 'not-an-icon', page: page() },
  ] });
  assert.deepEqual(site.pages.map((p) => [p.id, p.name, p.slug, p.icon]), [
    ['reviews', 'Reviews & MRs', 'reviews-mrs', 'list'],
    ['reviews2', 'Reviews & MRs', 'reviews-mrs-2', 'folder'],
    ['x', 'Page 3', 'team-notes', 'folder'],
  ]);
});

test('pages without a usable id or page are dropped, and there are at most 12 other pages', () => {
  const many = Array.from({ length: 20 }, (_, k) => ({ id: `p${k}`, name: `P${k}`, page: page() }));
  const site = L.sanitize({ page: page(), pages: [{ id: 'bad id!', name: 'x', page: page() }, { id: 'nopage', name: 'y' }, { id: 'home', name: 'Clash', page: page() }, ...many] });
  assert.equal(site.pages.length, L.MAX_PAGES);
  assert.equal(site.pages[0].id, 'p0');
});

test('the design is the same on every page: the home page sets it', () => {
  const site = L.sanitize({ page: { root: { props: { theme: 'light', accent: '#ff0000' } }, content: [] }, pages: [{ id: 'two', name: 'Two', page: { root: { props: { theme: 'dark' } }, content: [] } }] });
  assert.equal(site.pages[0].page.root.props.theme, 'light');
  assert.equal(site.pages[0].page.root.props.accent, '#ff0000');
});

test('there is one board for the whole site, wherever it is; other parts can be on every page', () => {
  const board = (id) => P('Board', id, { columns: [P('Column', `${id}-c`, { title: 'Doing' })] });
  const site = L.sanitize({ page: page(P('Urgent', 'u1')), pages: [
    { id: 'work', name: 'Work', page: page(board('b1'), P('Urgent', 'u2')) },
    { id: 'more', name: 'More', page: page(board('b2')) },
  ] });
  assert.ok(types(site.page).includes('Urgent'));
  assert.ok(types(site.pages[0].page).includes('Board') && types(site.pages[0].page).includes('Urgent'));
  assert.ok(!types(site.pages[1].page).includes('Board'), 'a second board is dropped');
  assert.deepEqual(L.columnsOf(site).map((c) => c.title), ['Doing'], 'the board on another page sets the columns');
});

test('part ids are unique across the whole site', () => {
  const site = L.sanitize({ page: page(P('Heading', 'same')), pages: [{ id: 'two', name: 'Two', page: page(P('Heading', 'same'), P('Heading', 'other')) }] });
  assert.deepEqual(types(site.pages[0].page).filter((t) => t === 'Heading').length, 1);
});

test('every page keeps a My board button, so the editor can be opened from it', () => {
  const site = L.sanitize({ page: page(), pages: [{ id: 'two', name: 'Two', page: page(P('Heading', 'h')) }] });
  for (const p of L.allPages(site)) assert.ok(types(p.page).includes('MenuButton'), p.id);
});

test('a page menu lists the pages, and a button can open a page that exists', () => {
  const site = L.sanitize({ page: page(P('PageMenu', 'nav', { look: 'tabs' }), P('LinkButton', 'go', { action: 'page', page: 'two' }), P('LinkButton', 'gone', { action: 'page', page: 'nope' })),
    pages: [{ id: 'two', name: 'Two', page: page() }] });
  const nodes = []; L.walk(site.page.content, (n) => nodes.push(n));
  const by = (id) => nodes.find((n) => n.props.id === id).props;
  assert.equal(by('nav').look, 'tabs');
  assert.equal(by('go').page, 'two');
  assert.equal(by('gone').page, 'home', 'a missing page falls back to the home page');
});

test('uploaded pictures share one allowance across all pages', () => {
  const png = (n) => `data:image/png;base64,${'A'.repeat(n - 22)}`;
  const img = (id) => P('Image', id, { src: png(L.IMAGE_MAX - 30) });
  const site = L.sanitize({ page: page(img('a')), pages: [{ id: 'two', name: 'Two', page: page(img('b')) }, { id: 'three', name: 'Three', page: page(img('c')) }] });
  const kept = L.allPages(site).flatMap((p) => p.page.content).filter((n) => n.props.src).length;
  assert.ok(kept * (L.IMAGE_MAX - 30) <= L.IMAGE_BUDGET, `kept ${kept}`);
});

test('pages are found by address, and an unknown address means the home page', () => {
  const site = L.sanitize({ page: page(), pages: [{ id: 'two', name: 'Two', page: page() }] });
  assert.equal(L.pageAt(site, 'two').id, 'two');
  assert.equal(L.pageAt(site, '').id, 'home');
  assert.equal(L.pageAt(site, 'missing').id, 'home');
});

test('a new page gets a fresh id and address, and a copy of the home top bar so moving around still works', () => {
  const site = L.defaultLayout();
  const fresh = L.newPage(site, 'Team');
  assert.equal(fresh.slug, 'team');
  assert.ok(!L.allPages(site).some((p) => p.id === fresh.id));
  assert.ok(types(fresh.page).includes('Header') && types(fresh.page).includes('MenuButton'));
  const ids = new Set(); L.walk(site.page.content, (n) => ids.add(n.props.id));
  L.walk(fresh.page.content, (n) => assert.ok(!ids.has(n.props.id), `id ${n.props.id} reused`));
  // Saved together it passes the checks unchanged.
  const saved = L.sanitize({ ...site, pages: [fresh] });
  assert.deepEqual(types(saved.pages[0].page), types(fresh.page));
});

test('a template used on one page never clashes with the others', () => {
  const site = L.sanitize({ page: page(P('Heading', 'Header-t1'), P('Board', 'b', { columns: [P('Column', 'review', { title: 'Mine', statuses: ['review'] })] })), pages: [{ id: 'two', name: 'Two', page: page() }] });
  const taken = new Set(); L.walkSite(site, (n) => taken.add(n.props.id));
  // On another page: the same board again, and no id already used elsewhere.
  const other = L.fitTemplate(site, 'two', L.defaultLayout('classic').page.content);
  assert.ok(!types({ content: other }).includes('Board') && types({ content: other }).includes('BoardView'), 'the board stays where it is, and this page shows it too');
  L.walk(other, (n) => assert.ok(!taken.has(n.props.id), `id ${n.props.id} clashes`));
  // On the board's own page: the board keeps its columns and settings.
  const own = L.fitTemplate(site, 'home', L.defaultLayout('sidebar').page.content);
  const nodes = []; L.walk(own, (n) => nodes.push(n));
  assert.deepEqual(nodes.filter((n) => n.type === 'Column').map((n) => [n.props.id, n.props.title]), [['review', 'Mine']]);
  // With no board anywhere, the template's board keeps its built-in column ids.
  const bare = L.sanitize({ page: page(), pages: [{ id: 'two', name: 'Two', page: page() }] });
  const fresh = L.fitTemplate(bare, 'two', L.defaultLayout('classic').page.content);
  const cols = []; L.walk(fresh, (n) => { if (n.type === 'Column') cols.push(n.props.id); });
  assert.deepEqual(cols, ['notStarted', 'inProgress', 'created', 'review', 'approved']);
});

test('adding the first page also adds a page menu, so the new page can be reached; new pages get padding like templates', () => {
  const site = L.defaultLayout('classic');
  const { layout, page: added } = L.addPage(site, 'Team');
  const menus = (p) => types(p).filter((t) => t === 'PageMenu').length;
  assert.equal(menus(layout.page), 1, 'home gets a page menu');
  assert.equal(menus(added.page), 1, 'the new page has one too');
  assert.equal(layout.pages.at(-1).id, added.id);
  // The heading sits in a padded group, like the templates' main area.
  const main = added.page.content.find((n) => n.type === 'Group');
  assert.ok(main && main.props.style.padding === 'normal' && main.props.items.some((n) => n.type === 'Heading'));
  // A second page doesn't add another menu to home.
  const again = L.addPage(layout, 'More');
  assert.equal(menus(again.layout.page), 1);
  assert.equal(menus(again.page.page), 1);
  // Saved, it passes the checks unchanged.
  assert.deepEqual(L.sanitize(again.layout).pages.map((p) => types(p.page)), again.layout.pages.map((p) => types(p.page)));
});

test('the heading a new page starts with follows its name until you write your own', () => {
  const { page: added } = L.addPage(L.defaultLayout(), 'New page');
  const headings = (p) => { const out = []; L.walk(p.page.content, (n) => { if (n.type === 'Heading') out.push(n.props.text); }); return out; };
  assert.deepEqual(headings(L.renameHeading(added, 'New page', 'My work')), ['My work']);
  assert.deepEqual(headings(added), ['New page'], 'the page given is left alone');
  const own = L.renameHeading(added, 'New page', 'Hello');
  assert.deepEqual(headings(L.renameHeading(own, 'New page', 'My work')), ['Hello']);
});

const mine = () => P('Board', 'b', { tabs: false, style: { height: 'screen' }, rules: [{ field: 'label', op: 'is', value: 'Bug', action: 'hide' }], columns: [P('Column', 'review', { title: 'Mine', statuses: ['review'] })] });
const other = (id, ...content) => ({ id, name: id, page: page(...content) });
const titles = (site) => L.columnsOf(site).map((c) => c.title);

test('any page can show the board too; it stays one board, at most once on a page', () => {
  const site = L.sanitize({ page: page(mine()), pages: [other('two', P('BoardView', 'v1'), P('BoardView', 'v2')), other('three', P('BoardView', 'v3'))] });
  assert.deepEqual(site.pages.map((p) => types(p.page).filter((t) => t === 'BoardView').length), [1, 1]);
  assert.deepEqual(titles(site), ['Mine']);
  const both = L.sanitize({ page: page(P('BoardView', 'v'), P('Group', 'g', { items: [mine(), P('BoardView', 'w')] })) });
  assert.deepEqual(types(both.page).filter((t) => t.startsWith('Board')), ['Board'], 'never beside the board itself');
});

test('taking the board off its page moves it, with its columns and rules, to a page that shows it', () => {
  const before = L.sanitize({ page: page(mine()), pages: [other('two', P('Group', 'g', { items: [P('BoardView', 'v', { style: { height: 'short' } })] }))] });
  const after = JSON.parse(JSON.stringify(before));
  after.page.content = after.page.content.filter((n) => n.type !== 'Board');
  const site = L.sanitize(L.settleBoard(after, L.boardNode(before)));
  assert.ok(types(site.pages[0].page).includes('Board') && !types(site.pages[0].page).includes('BoardView'));
  assert.deepEqual([titles(site), L.boardOf(site).rules.length, L.boardOf(site).tabs], [['Mine'], 1, false]);
  let moved; L.walkSite(site, (n) => { if (n.type === 'Board') moved = n; });
  assert.deepEqual(moved.props.style, { height: 'short' }, 'it keeps the size it had on that page');
});

test('the board added to a site without one starts with the usual columns; otherwise nothing changes', () => {
  const bare = L.sanitize({ page: page(), pages: [other('two', P('BoardView', 'v'))] });
  assert.equal(L.columnsOf(L.sanitize(L.settleBoard(bare, null))).length, 5);
  const site = L.sanitize({ page: page(mine()), pages: [other('two', P('BoardView', 'v'))] });
  assert.equal(L.settleBoard(site, null), site);
  const none = L.sanitize({ page: page() });
  assert.equal(L.settleBoard(none, L.boardNode(site)), none, 'removed on purpose');
});
