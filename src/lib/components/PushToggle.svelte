<script lang="ts">
	import { Button, Text, toasts } from '@ruckc/truss-ui';
	import { onMount } from 'svelte';
	import { subscribePush, unsubscribePush } from '#lib/push.remote.ts';

	/** Turns push notifications on or off for this browser or installed app. */
	let { publicKey }: { publicKey: string } = $props();
	let status = $state<'checking' | 'unsupported' | 'blocked' | 'off' | 'on'>('checking');
	let busy = $state(false);

	const registration = () => navigator.serviceWorker.ready;
	onMount(async () => {
		if (
			!('serviceWorker' in navigator) ||
			!('PushManager' in window) ||
			!('Notification' in window)
		)
			return void (status = 'unsupported');
		if (Notification.permission === 'denied') return void (status = 'blocked');
		status = (await (await registration()).pushManager.getSubscription()) ? 'on' : 'off';
	});

	async function enable() {
		busy = true;
		try {
			if ((await Notification.requestPermission()) !== 'granted') return void (status = 'blocked');
			const sub = await (
				await registration()
			).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
			const { endpoint, keys } = sub.toJSON();
			await subscribePush({ endpoint: endpoint!, p256dh: keys!.p256dh, auth: keys!.auth });
			status = 'on';
		} catch (e) {
			console.error(e);
			toasts.danger('Notifications could not be turned on for this device.');
		} finally {
			busy = false;
		}
	}

	async function disable() {
		busy = true;
		try {
			const sub = await (await registration()).pushManager.getSubscription();
			if (sub) {
				await unsubscribePush({ endpoint: sub.endpoint });
				await sub.unsubscribe();
			}
			status = 'off';
		} catch (e) {
			console.error(e);
			toasts.danger('Notifications could not be turned off.');
		} finally {
			busy = false;
		}
	}
</script>

{#if status === 'unsupported'}
	<Text class="muted">
		This browser cannot receive push notifications. On an iPhone or iPad, add Maint to the Home
		Screen first (Share, then Add to Home Screen) and open it from there.
	</Text>
{:else if status === 'blocked'}
	<Text class="muted">
		Notifications are blocked for Maint in this browser. Allow them in the browser's site settings,
		then reload.
	</Text>
{:else if status === 'on'}
	<div>
		<Button variant="outlined" icon="bell" loading={busy} onclick={disable}>
			Turn off on this device
		</Button>
	</div>
{:else}
	<div>
		<Button icon="bell" loading={busy} disabled={status === 'checking'} onclick={enable}>
			Turn on for this device
		</Button>
	</div>
{/if}
