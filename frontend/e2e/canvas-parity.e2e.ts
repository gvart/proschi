import type { Page } from '@playwright/test';
import { appendCode, canvasNodes, chooseOption, editorText, expect, expectTopBarClear, setMode, test, waitForCanvas } from './fixtures';

// The canvas edits in Visual mode; the code a test starts from is typed in Code mode first.
test.use({ mode: 'visual' });

/**
 * The practice canvas and the editor's behave the same (6.1): the practice
 * canvas pins dragged nodes, has Auto-layout, the load overlay and the right-
 * click menu; the editor has the Flows builder. The interview's whiteboard has
 * no load overlay, which would give its estimates away.
 */

const node = (page: Page, name: string) => canvasNodes(page).filter({ hasText: name });
/** A component on the Flows view's architecture map, which picks a step's end while one is picked. */
const onMap = (page: Page, name: string) => page.getByTestId('flows-map').getByRole('button', { name, exact: true });

/** Waits until the layout is done and the nodes stop moving. */
async function layoutSettled(page: Page) {
  await expect(page.locator('[data-layout-busy]')).toHaveCount(0);
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await canvasNodes(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON())));
      const same = now === last;
      last = now;
      return same;
    }, { intervals: [250] })
    .toBe(true);
}

async function drag(page: Page, name: string, dx: number, dy: number) {
  const box = (await node(page, name).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

async function openProblem(page: Page) {
  await page.goto('practice/#/url-shortener');
  await waitForCanvas(page, 2);
  await layoutSettled(page);
}

test.describe('the practice canvas', () => {
  test('shows the load overlay by default, with its legend and the edges’ load, and remembers turning it off', async ({ page }) => {
    await openProblem(page);
    const toggle = page.getByRole('button', { name: 'Overlay: load' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    // The pane is narrow: the legend starts folded, and the diagram fits below the whole top bar.
    const legend = page.getByRole('group', { name: 'Load legend' });
    await expect(legend).toBeVisible();
    await expect(legend).not.toHaveAttribute('open', '');
    await expectTopBarClear(page);
    // Opened by hand, it stays open.
    await legend.locator('summary').click();
    await expect(page.getByText('Bottleneck: at 70% or more')).toBeVisible();
    await expect(page.locator('.pc-edge-load').first()).toContainText('rps');
    await page.reload();
    await waitForCanvas(page, 2);
    await expect(page.getByRole('group', { name: 'Load legend' })).toHaveAttribute('open', '');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.pc-edge-load')).toHaveCount(0);
    await page.reload();
    await waitForCanvas(page, 2);
    await expect(page.getByRole('button', { name: 'Overlay: load' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('dragging a component pins it in the code, Auto-layout unpins it, and the problem’s own stay', async ({ page }) => {
    await openProblem(page);
    await expect(page.getByRole('button', { name: 'Auto-layout' })).toHaveCount(0);
    await drag(page, 'Shortener API', 120, 60);
    await expect.poll(() => editorText(page)).toMatch(/^api "Shortener API" \[REST API\] pos -?\d+,-?\d+$/m);
    await layoutSettled(page);

    // The visitor is the problem's: it goes back, and the code is left alone.
    // Its place on the canvas (the node's transform): dragging selects it, which draws its box a little larger.
    const at = () => node(page, 'Visitor').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
    const before = await at();
    await drag(page, 'Visitor', -150, 0);
    await expect(page.getByRole('status').filter({ hasText: '“Visitor” comes with the problem' })).toBeVisible();
    await expect.poll(async () => Math.abs((await at()) - before)).toBeLessThan(3);
    expect(await editorText(page)).not.toMatch(/^visitor .*pos/m);

    // Its menu offers only what can be done to it: not Rename or Delete, which it would refuse.
    await node(page, 'Visitor').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Visitor actions' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Rename/ })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: /Delete/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Nor its settings, or the command bar.
    await node(page, 'Visitor').click();
    await expect(page.getByRole('region', { name: 'Visitor settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete Visitor' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Auto-layout' }).click();
    await expect.poll(() => editorText(page)).not.toContain(' pos ');
    await expect(page.getByRole('button', { name: 'Auto-layout' })).toHaveCount(0);
  });

  test('the right-click menu renames, duplicates, connects and unpins', async ({ page }) => {
    await openProblem(page);
    await node(page, 'Shortener API').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Shortener API actions' });
    await expect(menu.getByRole('menuitem', { name: 'Unpin position' })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: /Duplicate/ }).click();
    await expect.poll(() => editorText(page)).toMatch(/^api2 "Shortener API 2" \[REST API\]/m);
    await waitForCanvas(page, 3);
    await layoutSettled(page);

    await node(page, 'Shortener API').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    await page.locator('.pc-node__name-field').fill('Links API');
    await page.locator('.pc-node__name-field').press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/^api "Links API" \[REST API\]/m);
    await layoutSettled(page);

    await node(page, 'Links API').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Connect to…' }).click();
    const finder = page.getByRole('dialog', { name: 'Connect Links API to' });
    await finder.getByRole('combobox').fill('api2');
    await page.keyboard.press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/^api -> api2 : HTTP$/m);
  });

  test('Ctrl+D duplicates the selection and / finds a component', async ({ page }) => {
    await openProblem(page);
    await node(page, 'Shortener API').click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect.poll(() => editorText(page)).toMatch(/^api2 "Shortener API 2"/m);
    await layoutSettled(page);
    await page.locator('.react-flow__pane').click({ position: { x: 30, y: 300 } });
    await page.keyboard.press('/');
    await expect(page.getByRole('dialog', { name: 'Find a component' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Find a component' })).toHaveCount(0);
  });

  test('Ctrl+D with the problem’s own visitor duplicates the rest and says why the visitor stays', async ({ page }) => {
    await openProblem(page);
    await node(page, 'Visitor').click();
    await node(page, 'Shortener API').click({ modifiers: ['Shift'] });
    await page.keyboard.press('ControlOrMeta+d');
    await expect.poll(() => editorText(page)).toMatch(/^api2 "Shortener API 2"/m);
    await expect(page.getByRole('status').filter({ hasText: '“Visitor” comes with the problem, so not copied.' })).toBeVisible();
  });

  test('Ctrl+D on the problem’s own visitor alone says why it isn’t copied', async ({ page }) => {
    await openProblem(page);
    await node(page, 'Visitor').click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(page.getByRole('status').filter({ hasText: /^“Visitor” comes with the problem, so not copied\.$/ })).toBeVisible();
  });

  test('has the minimap toggle', async ({ page }) => {
    await openProblem(page);
    await page.getByRole('button', { name: 'Minimap' }).click();
    await expect(page.locator('.react-flow__minimap')).toBeVisible();
    await page.getByRole('button', { name: 'Minimap' }).click();
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  });
});

test.describe('the interview whiteboard', () => {
  test('has no load overlay', async ({ page }) => {
    await page.goto('practice/#/interview');
    await page.getByRole('radio', { name: 'Choose a problem' }).click();
    const picker = page.getByRole('dialog', { name: 'Choose a problem' });
    await picker.getByRole('searchbox', { name: 'Search problems' }).fill('URL Shortener');
    await picker.getByRole('list', { name: 'Problems' }).getByRole('button', { name: /URL Shortener/ }).first().click();
    const setup = page.getByTestId('interview-setup');
    while ((await setup.getAttribute('data-step')) !== 'review') await setup.getByRole('button', { name: /^Continue/ }).click();
    await page.getByRole('button', { name: 'Start the interview' }).click();
    for (const label of ['Estimate', 'Design']) await page.getByRole('button', { name: `Next: ${label}` }).click();
    await waitForCanvas(page, 2);
    await expect(page.getByRole('region', { name: 'Whiteboard' }).getByRole('button', { name: 'Add component' })).toBeVisible();
    await expect(page.getByRole('button', { name: /load$/ })).toHaveCount(0);
    await expect(page.locator('.pc-edge-load')).toHaveCount(0);
  });
});

test.describe('the editor canvas', () => {
  test('has the Flows builder: a use case and a step picked on the canvas', async ({ page }) => {
    await page.goto('app/');
    await waitForCanvas(page, 1);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(canvasNodes(page)).toHaveCount(0);
    await setMode(page, 'code');
    await appendCode(page, 'user "User" [Actor]\napi "API" [REST API]\nuser -> api\n');
    await setMode(page, 'visual');
    await waitForCanvas(page, 2);
    await layoutSettled(page);

    await page.getByRole('button', { name: 'Flows' }).click();
    const flows = page.getByRole('region', { name: 'Flows' });
    // With none yet, the view asks the first one's name: Enter adds it. Then the bar's title is its name, and its menu starts another.
    const first = flows.getByRole('textbox', { name: 'Name the first use case' });
    await expect(first).toBeFocused();
    await first.fill('Browse');
    await first.press('Enter');
    await expect.poll(() => editorText(page)).toContain('usecase "Browse"');
    await expect(flows.getByRole('button', { name: 'Rename the use case Browse' })).toBeVisible();
    const name = flows.getByRole('textbox', { name: 'New use case' });
    await flows.getByRole('button', { name: 'Use case actions' }).click();
    await page.getByRole('menuitem', { name: 'New use case…' }).click();
    await expect(name).toBeFocused();
    await name.press('Escape');
    await expect(flows.getByRole('button', { name: 'Rename the use case Browse' })).toBeFocused();
    await flows.getByRole('button', { name: 'Use case actions' }).click();
    await page.getByRole('menuitem', { name: 'New use case…' }).click();
    await name.fill('Search');
    await name.press('Enter');
    await expect.poll(() => editorText(page)).toContain('usecase "Search"');
    // The view follows the header's picker, the editor's one: no second picker in the view.
    await expect(flows.getByRole('combobox', { name: 'Use case' })).toHaveCount(0);
    const topBar = page.getByTitle(/^Use case: the flow Play runs/);
    await expect(topBar).toHaveAttribute('data-value', 'search');
    await chooseOption(topBar, 'Browse');
    await expect(flows.getByRole('button', { name: 'Rename the use case Browse' })).toBeVisible();
    // With no steps, its draft is already there, from the actor: a click on the map picks what it calls.
    const draft = flows.locator('[data-draft]');
    await expect(draft.locator('[data-draft-band]')).toHaveAccessibleName('New step: User starts. Click what it calls.');
    await onMap(page, 'API').click();
    // Picking selects nothing, so no settings open in the builder's place.
    await expect(page.getByRole('region', { name: /settings/ })).toHaveCount(0);
    // The operations come from the API's type: pick GET, then type the path.
    const label = draft.getByRole('combobox', { name: 'Operation' });
    await expect(label).toBeFocused();
    await page.getByRole('listbox', { name: 'Labels' }).getByRole('option', { name: /^GET\b/ }).click();
    await expect(label).toHaveValue('GET /');
    await label.pressSequentially('items');
    await label.press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/user -> api : GET \/items/);
    await page.keyboard.press('Escape');
    await expect(draft).toHaveCount(0);

    // On a wide screen the Flows view is over the canvas and its rail; back on the architecture, the palette is a click away.
    await expect(page.getByRole('button', { name: 'Add component' })).toBeHidden();
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Architecture', exact: true }).click();
    await page.getByRole('button', { name: 'Add component' }).click();
    await expect(page.getByRole('region', { name: 'Components' })).toBeVisible();
    await expect(flows).toHaveCount(0);
  });

  test('builds a flow in a row: each step starts where the last went, Reply answers, a warning shows before adding', async ({ page }) => {
    await page.goto('app/');
    await waitForCanvas(page, 1);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(canvasNodes(page)).toHaveCount(0);
    await setMode(page, 'code');
    await appendCode(page, 'web "Web" [Browser]\napi "API" [REST API]\ndb "DB" [PostgreSQL]\nweb -> api\napi -> db\n');
    await setMode(page, 'visual');
    await waitForCanvas(page, 3);
    await layoutSettled(page);

    await page.getByRole('button', { name: 'Flows' }).click();
    const flows = page.getByRole('region', { name: 'Flows' });
    // With no use case yet, the view asks the first one's name.
    const first = flows.getByRole('textbox', { name: 'Name the first use case' });
    await first.fill('Order');
    await first.press('Enter');
    const draft = flows.locator('[data-draft]');
    const status = draft.locator('[data-draft-band]');
    const label = (kind: 'Operation' | 'Answer') => draft.getByRole('combobox', { name: kind });

    // It starts at the web, the flow's caller: one click picks where it goes.
    await expect(status).toHaveAccessibleName('New step: Web starts. Click what it calls.');
    await onMap(page, 'API').click();
    await label('Operation').fill('POST /orders');
    await label('Operation').press('Enter');
    // The next step starts at the API: one click picks where it goes.
    await expect(status).toHaveAccessibleName('New step: Added. Next from API: click where it goes. Escape to stop.');
    await onMap(page, 'DB').click();
    // An operation PostgreSQL does not have warns before it is added.
    await label('Operation').fill('persist order');
    await expect(draft.getByRole('note', { name: 'Problems with this step' })).toContainText("PostgreSQL has no operation 'persist'");
    await label('Operation').fill('INSERT order');
    await expect(draft.getByRole('note', { name: 'Problems with this step' })).toHaveCount(0);
    await label('Operation').press('Enter');
    // A reply answers the latest open request: the DB back to the API, then the API back to the web.
    await draft.getByRole('button', { name: 'Reply to 2: DB answers API' }).click();
    await label('Answer').fill('1 row');
    await label('Answer').press('Enter');
    await draft.getByRole('button', { name: 'Reply to 1: API answers Web' }).click();
    await label('Answer').fill('201');
    await label('Answer').press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/web -> api : POST \/orders\n\s+api -> db : INSERT order\n\s+db --> api : 1 row\n\s+api --> web : 201\n/);
    await expect(flows.getByRole('listbox', { name: 'Sequence of Order' }).getByRole('option')).toHaveCount(4);
    await page.keyboard.press('Escape');
    await expect(draft).toHaveCount(0);
  });

  test('edits, moves and inserts steps, shows parallel blocks and failed calls, and renames a use case', async ({ page }) => {
    await page.goto('app/');
    await waitForCanvas(page, 1);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(canvasNodes(page)).toHaveCount(0);
    await setMode(page, 'code');
    await appendCode(
      page,
      'web "Web" [Browser]\napi "API" [REST API]\ndb "DB" [PostgreSQL]\nweb -> api\napi -> db\nusecase "Order" {\n  web -> api : POST /orders\n  par {\n    api -> db : INSERT order\n    api -x db : SELECT order\n  }\n  api --> web : 201\n}\n',
    );
    await setMode(page, 'visual');
    await waitForCanvas(page, 3);
    await page.getByRole('button', { name: 'Flows' }).click();
    const flows = page.getByRole('region', { name: 'Flows' });
    const sequence = flows.getByRole('listbox', { name: 'Sequence of Order' });
    const message = (name: RegExp) => sequence.getByRole('option', { name });
    await expect(flows.locator('[data-frame-title="parallel"]')).toContainText('At the same time');
    await expect(message(/API to DB: SELECT order/)).toHaveAccessibleName(/\(fails\)$/);

    // Click a step, then Enter, to change its label in place, on its arrow.
    await message(/INSERT order/).click();
    await page.keyboard.press('Enter');
    await flows.getByRole('combobox', { name: 'Operation' }).fill('UPDATE order');
    await page.keyboard.press('Enter');
    await expect.poll(() => editorText(page)).toContain('    api -> db : UPDATE order\n');

    // Move the first step down, past the parallel block, and back with the keyboard.
    await message(/POST \/orders/).click();
    await flows.getByRole('button', { name: 'Move the step down' }).click();
    await expect.poll(() => editorText(page)).toMatch(/ {2}\}\n {2}web -> api : POST \/orders\n {2}api --> web : 201/);
    await message(/POST \/orders/).press('Alt+ArrowUp');
    await expect.poll(() => editorText(page)).toMatch(/usecase "Order" \{\n {2}web -> api : POST \/orders\n {2}par \{/);

    // Insert a step before the response: it starts where the step before it went.
    await message(/POST \/orders/).hover();
    await flows.getByRole('button', { name: 'Add a step before step 4' }).click();
    await expect(flows.locator('[data-draft-band]')).toHaveAccessibleName('New step: From DB. Click where it goes.');
    await onMap(page, 'API').click();
    await flows.locator('[data-draft-field]').getByRole('combobox', { name: 'Answer' }).fill('done');
    await page.keyboard.press('Enter');
    await expect.poll(() => editorText(page)).toMatch(/ {2}db --> api : done\n {2}api --> web : 201/);
    await page.keyboard.press('Escape');

    // Rename the use case.
    await flows.getByRole('button', { name: 'Rename the use case Order' }).click();
    const rename = flows.getByRole('textbox', { name: 'Rename the use case Order' });
    await rename.fill('Place order');
    await rename.press('Enter');
    await expect.poll(() => editorText(page)).toContain('usecase "Place order" {');
  });

  test("composes a step's headers, payload and fan-out, and gives an untyped component operations", async ({ page }) => {
    await page.goto('app/');
    await waitForCanvas(page, 1);
    await page.getByRole('button', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'New diagram' }).click();
    await expect(canvasNodes(page)).toHaveCount(0);
    await setMode(page, 'code');
    await appendCode(page, 'web "Web" [Browser]\napi "API" [REST API]\npay "Payments" [Worker]\nweb -> api\napi -> pay\nusecase "Order" {\n}\n');
    await setMode(page, 'visual');
    await waitForCanvas(page, 3);
    await page.getByRole('button', { name: 'Flows' }).click();
    const flows = page.getByRole('region', { name: 'Flows' });
    const draft = flows.locator('[data-draft]');
    // The empty use case's draft starts at the web.
    await onMap(page, 'API').click();
    await draft.getByRole('combobox', { name: 'Operation' }).fill('POST /orders');
    await page.keyboard.press('Enter');
    await expect.poll(() => editorText(page)).toContain('  web -> api : POST /orders\n');
    await page.keyboard.press('Escape');
    // Its headers, payload and fan-out are in its details card.
    await flows.getByRole('listbox', { name: 'Sequence of Order' }).getByRole('option').first().click();
    await page.keyboard.press('d');
    const card = flows.getByRole('dialog', { name: 'Details of step 1' });
    // The headers are the REST API type's own.
    await card.getByPlaceholder('Filter headers').fill('author');
    await card.getByRole('button', { name: '+ Authorization' }).click();
    await card.getByLabel('Payload or note').fill('{"sku": 7}');
    await card.getByLabel('Calls per request').fill('2');
    await card.getByLabel('Calls per request').press('Tab');
    await expect.poll(() => editorText(page)).toContain('  web -> api : x2 POST /orders header Authorization {"sku": 7}\n');
    await page.keyboard.press('Escape');

    // A Worker takes any label; the draft offers to give it operations of its own.
    await page.keyboard.press('n');
    await onMap(page, 'Payments').click();
    await draft.getByRole('combobox', { name: 'Operation' }).fill('charge card');
    await draft.getByRole('button', { name: /^Give Payments operations of its own/ }).click();
    await expect.poll(() => editorText(page)).toMatch(/type Payments extends Worker \{\n {2}op write charge\n\}/);
    await expect.poll(() => editorText(page)).toContain('pay "Payments" [Payments]');
  });

  test('with the rail open the canvas is narrow: the legend folds, no node sits under the top bar, the hint shortens clear of the controls', async ({ page }) => {
    // Visual mode's canvas has the whole width: a smaller window makes it narrow beside the rail (Flows is under it).
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto('app/');
    await waitForCanvas(page, 3);
    await layoutSettled(page);
    const legend = page.getByRole('group', { name: 'Load legend' });
    await expect(legend).toHaveAttribute('open', '');
    await expectTopBarClear(page);

    await page.getByRole('button', { name: 'Add component' }).click();
    await expect(page.getByRole('region', { name: 'Components' })).toBeVisible();
    await expect(legend).not.toHaveAttribute('open', '');
    // After the diagram glides to its new fit.
    await page.waitForTimeout(600);
    await layoutSettled(page);
    await expectTopBarClear(page);
    const hint = page.getByText('? for shortcuts', { exact: true });
    await expect(hint).toBeVisible();
    const [h, c] = [(await hint.boundingBox())!, (await page.locator('.react-flow__controls:visible').boundingBox())!];
    expect(h.x > c.x + c.width || h.y > c.y + c.height || h.y + h.height < c.y).toBe(true);
  });
});
