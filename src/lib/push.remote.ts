import * as v from 'valibot';
import { error } from '@sveltejs/kit';
import { command, getRequestEvent } from '$app/server';
import { requireUser } from '#lib/server/auth.ts';
import { newId, now, run } from '#lib/server/db.ts';
import { allowedEndpoint, sendPush } from '#lib/server/push.ts';

/** Turning push notifications on and off for the device in hand. */
const key = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{16,200}$/));
const endpoint = v.pipe(v.string(), v.maxLength(1000));

export const subscribePush = command(
	v.object({ endpoint, p256dh: key, auth: key }),
	async (sub) => {
		const user = requireUser(getRequestEvent().locals);
		if (!allowedEndpoint(sub.endpoint)) error(400, 'Unsupported push service');
		// A device belongs to whoever enabled notifications on it last.
		await run(`delete from push_subscriptions where endpoint = ?`, sub.endpoint);
		await run(
			`insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) values (?, ?, ?, ?, ?, ?)`,
			newId(),
			user.id,
			sub.endpoint,
			sub.p256dh,
			sub.auth,
			now()
		);
		await sendPush([user.id], {
			title: 'Notifications are on',
			body: 'Maint will tell you here when maintenance needs attention.',
			url: '/settings',
			tag: 'push-enabled'
		});
	}
);

export const unsubscribePush = command(v.object({ endpoint }), async (sub) => {
	const user = requireUser(getRequestEvent().locals);
	await run(
		`delete from push_subscriptions where endpoint = ? and user_id = ?`,
		sub.endpoint,
		user.id
	);
});
