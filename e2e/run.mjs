// End-to-end smoke test: starts mocks and `vite dev`, then drives the main flows in a real browser.
// Run with `npm run test:e2e`. Uses local D1/R2 state under .wrangler/e2e, wiped on each run.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { generateKeyPairSync } from 'node:crypto';
import { startMock } from './mock.mjs';

const APP = 5188,
	MOCK = 5189;
const base = `http://localhost:${APP}`;
const shots = process.env.SHOTS_DIR;
fs.rmSync('.wrangler/e2e', { recursive: true, force: true });
// A throwaway client key: the app signs with the private half, the mock provider verifies with the public half.
const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const kid = 'e2e-key';
const mock = await startMock(MOCK, { ...keys.publicKey.export({ format: 'jwk' }), kid });
const dev = spawn('npx', ['vite', 'dev', '--port', String(APP), '--strictPort'], {
	env: {
		...process.env,
		E2E_STATE: '.wrangler/e2e',
		TASKS_URL: `http://localhost:${MOCK}`,
		GEMINI_BASE_URL: `http://localhost:${MOCK}`,
		GEMINI_API_KEY: 'test',
		OIDC_ISSUER: `http://localhost:${MOCK}`,
		OIDC_CLIENT_ID: 'maint',
		OIDC_PRIVATE_KEY: JSON.stringify({ ...keys.privateKey.export({ format: 'jwk' }), kid }),
		VAPID_PRIVATE_KEY: JSON.stringify(keys.privateKey.export({ format: 'jwk' })),
		SESSION_SECRET: 'e2e-session-secret-0123456789abcdef',
		SYNC_SECRET: 'e2e-sync'
	},
	stdio: ['ignore', 'pipe', 'pipe'],
	detached: true
});
let log = '';
dev.stdout.on('data', (d) => (log += d));
dev.stderr.on('data', (d) => (log += d));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
let failed = false;
let page;
try {
	for (let i = 0; ; i++) {
		if (
			await fetch(base + '/oauth/client.json').then(
				(r) => r.ok,
				() => false
			)
		)
			break;
		if (i > 90) throw new Error('dev server did not start');
		await new Promise((r) => setTimeout(r, 1000));
	}
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
	page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	const shot = async (name) =>
		shots && (await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }));
	const hydrated = () =>
		page.waitForFunction(() => document.documentElement.dataset.hydrated === 'true');
	const go = async (url) => {
		await page.goto(url);
		await hydrated();
	};
	// Forms are remote functions: a submit is a request to /_app/remote, after which the page's data is refreshed.
	const post = async (button) => {
		await Promise.all([
			page.waitForResponse((r) => r.url().includes('/_app/remote/'), { timeout: 120_000 }),
			button.click()
		]);
		await page.waitForLoadState('networkidle');
	};
	const step = async (name, fn) => {
		await fn();
		console.log('ok', name);
	};

	await step('sign in and create a space', async () => {
		await go(base + '/');
		// The real OpenID Connect flow, against the mock identity provider.
		await page.getByRole('link', { name: 'Sign in' }).click();
		await page.getByLabel('New space').waitFor();
		await hydrated();
		assert.equal(mock.calls.token.client_id, 'maint');
		assert.ok(mock.calls.token.client_assertion, 'authenticated with private_key_jwt');
		await page.getByLabel('New space').fill('Home');
		await post(page.getByRole('button', { name: 'Create space' }));
		await page.waitForURL(/\/s\//);
		await hydrated();
	});

	await step('connect Ruck Tasks (CIMD OAuth)', async () => {
		await go(base + '/settings');
		await page.getByRole('link', { name: 'Connect Ruck Tasks' }).click();
		await page.waitForURL(/\/settings/);
		await page.getByText('Connected', { exact: true }).waitFor();
		// With one space, the start page opens it.
		await go(base + '/');
		await page.waitForURL(/\/s\//);
		await hydrated();
	});

	await step('add a vehicle', async () => {
		await page.getByLabel('Name').fill('Honda CR-V');
		await page.getByLabel('Make').fill('Honda');
		await page.getByLabel('Model').fill('CR-V');
		await post(page.getByRole('button', { name: 'Add', exact: true }));
		await page.waitForURL(/\/a\//);
		await page.getByRole('heading', { name: 'Honda CR-V' }).waitFor();
		// The maintenance schedule is researched without being asked.
		await page.getByText('Change engine oil and filter').waitFor();
		assert.equal(mock.calls.gemini.length, 1);
	});

	await step('tabs switch sections', async () => {
		await hydrated();
		await page.getByRole('tab', { name: 'Metrics' }).click();
		await page.waitForURL(/\/metrics$/);
		await page.getByRole('button', { name: 'Add metric' }).waitFor();
	});
	const assetUrl = page.url().replace(/(\/a\/[^/?]+).*/, '$1');

	await step('add an odometer and a reading', async () => {
		await go(assetUrl + '/metrics');
		await page.getByLabel('Name').fill('Odometer');
		await page.getByLabel('Unit').fill('mi');
		await post(page.getByRole('button', { name: 'Add metric' }));
		await page.getByLabel('New reading (mi)').fill('40000');
		await post(page.getByRole('button', { name: 'Log reading' }));
		await page.getByText('40,000 mi').first().waitFor();
	});

	await step('research proposes jobs; accepting one creates a schedule and a task', async () => {
		await go(assetUrl + '/schedules');
		await page.getByText('Change engine oil and filter').waitFor();
		assert.equal(mock.tasks.size, 0, 'nothing is created before approval');
		await shot('proposals');
		await post(page.getByRole('button', { name: 'Accept and schedule' }).first());
		await page.getByText('In Ruck Tasks').waitFor();
		assert.equal(mock.tasks.size, 1);
		const t = [...mock.tasks.values()][0];
		assert.equal(t.title, 'Honda CR-V: Change engine oil and filter');
		assert.equal(t.project, 'Maintenance');
		assert.ok(t.due_at, 'task has a due date');
		assert.match(t.notes, /Due at 45,000 mi/);
		assert.match(JSON.stringify(mock.calls.gemini[0]), /google_search/);
	});

	await step('reaching the mileage flags the task as due now', async () => {
		await go(assetUrl + '/metrics');
		await page.getByLabel('New reading (mi)').fill('45100');
		await post(page.getByRole('button', { name: 'Log reading' }));
		await page.getByText('45,100 mi').first().waitFor();
		const t = mock.tasks.get('t1');
		assert.equal(t.priority, 1);
		assert.match(t.notes, /reached 45,100/);
		await go(assetUrl + '/schedules');
		await page.getByText('Overdue').waitFor();
	});

	await step(
		'completing the task in Ruck Tasks records a service and creates the next task',
		async () => {
			mock.tasks.get('t1').status = 'done';
			const res = await fetch(base + '/api/internal/sync', {
				method: 'POST',
				headers: { authorization: 'Bearer e2e-sync', 'content-type': 'application/json' },
				body: '{}'
			});
			assert.equal(res.status, 200);
			assert.deepEqual(await res.json(), { schedules: 1, failed: 0 });
			assert.equal(
				(
					await fetch(base + '/api/internal/sync', {
						method: 'POST',
						headers: { authorization: 'Bearer nope', 'content-type': 'application/json' },
						body: '{}'
					})
				).status,
				401
			);
			assert.equal(mock.tasks.size, 2);
			assert.match(mock.tasks.get('t2').notes, /Due at 50,100 mi/);
			await go(assetUrl + '/service');
			await page.getByText('Completed in Ruck Tasks.').waitFor();
		}
	);

	await step('upload an invoice, have it read, and log a service from it', async () => {
		await go(assetUrl + '/documents');
		await page.locator('input[type=file]').setInputFiles({
			name: 'invoice.png',
			mimeType: 'image/png',
			buffer: Buffer.from(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
				'base64'
			)
		});
		await post(page.getByRole('button', { name: 'Upload' }));
		await page.getByText(/Acme Auto/).waitFor();
		await shot('documents');
		await page.getByRole('link', { name: 'Create service record' }).click();
		await page.waitForURL(/\/service\/from\//);
		await hydrated();
		await page.getByText(/Prefilled from invoice.png/).waitFor();
		assert.equal(await page.getByLabel('What was done').inputValue(), 'Oil change');
		assert.equal(await page.getByLabel('Done by').inputValue(), 'Acme Auto');
		await shot('service-prefilled');
		await post(page.getByRole('button', { name: 'Save service record' }));
		await page.getByText('$120.50').waitFor();
		const img = await page.request.get(
			base + (await page.getByRole('link', { name: 'invoice.png' }).getAttribute('href'))
		);
		assert.equal(img.status(), 200);
		assert.equal(img.headers()['content-type'], 'image/png');
	});

	await step('logging a scheduled job in Maint closes its task and opens the next', async () => {
		await go(assetUrl + '/schedules');
		await page.getByRole('link', { name: 'Log as done' }).click();
		await page.waitForURL(/\/service\/schedule\//);
		await hydrated();
		await page.getByLabel('Odometer (mi)').fill('50200');
		await post(page.getByRole('button', { name: 'Save service record' }));
		await page.waitForURL(/\/service/);
		assert.equal(mock.tasks.get('t2').status, 'done');
		assert.equal(mock.tasks.size, 3);
		assert.match(mock.tasks.get('t3').notes, /Due at 55,200 mi/);
	});

	await step('a manual calendar schedule uses the RRULE input', async () => {
		await go(assetUrl + '/schedules');
		await page.getByLabel('Job').fill('Wash and wax');
		await shot('schedules');
		await post(page.getByRole('button', { name: 'Add schedule' }));
		await page.getByText('Wash and wax').first().waitFor();
		assert.equal(mock.tasks.size, 4);
	});

	await step(
		'a 12-month suggestion becomes a yearly schedule, and Yearly is offered in the form',
		async () => {
			await go(assetUrl + '/schedules');
			await post(page.getByRole('button', { name: 'Accept and schedule' }).first());
			await page
				.getByText(/^Yearly on day/)
				.first()
				.waitFor();
			assert.equal(mock.tasks.size, 5);
			assert.equal([...mock.tasks.values()].at(-1).title, 'Honda CR-V: Replace cabin air filter');
			await page.getByRole('combobox', { name: 'Repeat' }).click();
			await page.getByRole('option', { name: 'Yearly' }).waitFor();
			await page.keyboard.press('Escape');
		}
	);

	await step('other users cannot see the space, asset or files', async () => {
		const other = await browser.newContext();
		const p2 = await other.newPage();
		await p2.goto(base + '/auth/dev/mallory@example.com');
		assert.equal((await p2.goto(assetUrl)).status(), 404);
		const fileHref = await (async () => {
			await go(assetUrl + '/documents');
			return page.locator('a[href^="/files/"]').first().getAttribute('href');
		})();
		assert.equal((await p2.request.get(base + fileHref)).status(), 404);
		const anon = await browser.newContext();
		const r = await anon.request.get(base + fileHref, { maxRedirects: 0 });
		assert.equal(r.status(), 303);
		await anon.close();

		// Sharing one thing gives access to it (and what is inside it), not to the rest of the space.
		const spaceUrl =
			base +
			new URL(await page.getByRole('link', { name: 'Home' }).first().getAttribute('href'), base)
				.pathname;
		await go(spaceUrl);
		await page.getByLabel('Name').fill('Mower');
		await post(page.getByRole('button', { name: 'Add', exact: true }));
		await page.waitForURL(/\/a\//);
		const mowerUrl = page.url().replace(/(\/a\/[^/?]+).*/, '$1');
		await go(assetUrl);
		await page.getByLabel('Share with (email address)').fill('mallory@example.com');
		await post(page.getByRole('button', { name: 'Share', exact: true }));
		await page.getByText('mallory@example.com · viewer').waitFor();
		assert.equal((await p2.goto(assetUrl)).status(), 200);
		assert.equal((await p2.request.get(base + fileHref)).status(), 200);
		assert.equal((await p2.goto(mowerUrl)).status(), 404);
		await p2.goto(spaceUrl);
		await p2.getByText('Honda CR-V').first().waitFor();
		assert.equal(await p2.getByText('Mower').count(), 0, 'only the shared thing is listed');
		assert.equal(
			await p2.getByRole('button', { name: 'Add', exact: true }).count(),
			0,
			'a viewer cannot add'
		);
		await post(page.getByRole('button', { name: 'Stop sharing with mallory' }));
		assert.equal((await p2.goto(assetUrl)).status(), 404);
		await other.close();
	});

	await step('sign-in refuses an unverified email and a replayed callback', async () => {
		const ctx2 = await browser.newContext();
		const p3 = await ctx2.newPage();
		mock.idp.email = 'eve@example.com';
		mock.idp.verified = false;
		assert.equal((await p3.goto(base + '/auth/login')).status(), 403);
		mock.idp.verified = true;
		const callbacks = [];
		p3.on('request', (r) => r.url().includes('/auth/callback') && callbacks.push(r.url()));
		assert.equal((await p3.goto(base + '/auth/login')).status(), 200);
		assert.equal((await p3.goto(callbacks.at(-1))).status(), 400, 'state and code are single use');
		await p3.goto(base + '/');
		await p3.waitForFunction(() => document.documentElement.dataset.hydrated === 'true');
		await p3.getByRole('button', { name: 'Account' }).click();
		await p3.getByRole('menuitem', { name: 'Sign out' }).click();
		await p3.getByRole('link', { name: 'Sign in' }).waitFor();
		await ctx2.close();
	});

	await step('dashboard', async () => {
		await go(base + '/');
		await page.waitForURL(/\/s\//);
		await page.getByRole('heading', { name: 'Needs attention' }).waitFor();
		await shot('dashboard');
		// Settings and sign-out live in the account menu.
		await page.getByRole('button', { name: 'Account' }).click();
		await page.getByRole('menuitem', { name: 'Settings' }).click();
		await page.waitForURL(/\/settings$/);
		await page.getByRole('heading', { name: 'Notifications' }).waitFor();
		await go(assetUrl);
		await shot('overview');
	});

	assert.deepEqual(errors, [], 'no uncaught page errors');
	console.log('all e2e steps passed');
} catch (e) {
	failed = true;
	console.error(e);
	if (shots && page)
		await page.screenshot({ path: `${shots}/failure.png`, fullPage: true }).catch(() => {});
	console.error(log.split('\n').slice(-40).join('\n'));
} finally {
	await browser.close();
	try {
		process.kill(-dev.pid);
	} catch {}
	mock.close();
	process.exit(failed ? 1 : 0);
}
