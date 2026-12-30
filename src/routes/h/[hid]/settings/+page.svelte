<script lang="ts">
	import { Button, Card, Cluster, Heading, Input, Select, Stack, Tag } from '@ruckc/truss-ui';
	import { act, field } from '#lib/act.ts';
	import {
		invite,
		removeMember,
		renameHousehold,
		setRole,
		uninvite
	} from '#lib/households.remote.ts';

	let { data } = $props();
	const hid = $derived(data.household.id);
	const owner = $derived(data.household.role === 'owner');
	const roles = [
		{ value: 'owner', label: 'Owner', description: 'Manages members and everything else' },
		{
			value: 'editor',
			label: 'Editor',
			description: 'Adds and changes things, schedules and records'
		},
		{ value: 'viewer', label: 'Viewer', description: 'Read only' }
	];
	let inviteRole = $state('editor');
</script>

<Stack gap={6}>
	<Cluster gap={3} align="center">
		<Button href="/h/{data.household.id}" variant="minimal" icon="arrow-left" size="sm">
			{data.household.name}
		</Button>
	</Cluster>
	<Heading level={1} size="3xl">Members and settings</Heading>

	{#if owner}
		<form {...renameHousehold.enhance(act({ keep: true }))} class="row">
			<input type="hidden" name={field(renameHousehold, 'hid')} value={hid} />
			<Input
				name={field(renameHousehold, 'name')}
				label="Household name"
				value={data.household.name}
				required
				maxlength={80}
			/>
			<div class="fixed"><Button type="submit" variant="outlined">Rename</Button></div>
		</form>
	{/if}

	<section>
		<Heading level={2} size="xl">Members</Heading>
		<Stack gap={2}>
			{#each data.members as m (m.user_id)}
				<Card padding="sm">
					<Cluster justify="between" align="center" gap={3}>
						<div>
							<strong>{m.name}</strong>{m.user_id === data.me ? ' (you)' : ''}
							<div class="muted">{m.email}</div>
						</div>
						<Cluster gap={2} align="center">
							{#if owner}
								<form {...setRole.for(m.user_id).enhance(act({ keep: true }))}>
									<input type="hidden" name={field(setRole.for(m.user_id), 'hid')} value={hid} />
									<input
										type="hidden"
										name={field(setRole.for(m.user_id), 'user_id')}
										value={m.user_id}
									/>
									<Cluster gap={2} align="center">
										<Select
											name={field(setRole.for(m.user_id), 'role')}
											ariaLabel="Role of {m.name}"
											options={roles}
											value={m.role}
											size="sm"
										/>
										<Button type="submit" size="sm" variant="outlined">Save</Button>
									</Cluster>
								</form>
							{:else}
								<Tag>{m.role}</Tag>
							{/if}
							{#if owner || m.user_id === data.me}
								<form {...removeMember.for(m.user_id).enhance(act())}>
									<input
										type="hidden"
										name={field(removeMember.for(m.user_id), 'hid')}
										value={hid}
									/>
									<input
										type="hidden"
										name={field(removeMember.for(m.user_id), 'user_id')}
										value={m.user_id}
									/>
									<Button type="submit" size="sm" variant="minimal" intent="danger">
										{m.user_id === data.me ? 'Leave' : 'Remove'}
									</Button>
								</form>
							{/if}
						</Cluster>
					</Cluster>
				</Card>
			{/each}
			{#each data.invites as i (i.email)}
				<Card padding="sm">
					<Cluster justify="between" align="center">
						<div>
							<strong>{i.email}</strong>
							<div class="muted">
								Invited as {i.role}; joins when they sign in with this email address
							</div>
						</div>
						{#if owner}
							<form {...uninvite.for(i.email).enhance(act())}>
								<input type="hidden" name={field(uninvite.for(i.email), 'hid')} value={hid} />
								<input type="hidden" name={field(uninvite.for(i.email), 'email')} value={i.email} />
								<Button type="submit" size="sm" variant="minimal" intent="danger">
									Cancel invite
								</Button>
							</form>
						{/if}
					</Cluster>
				</Card>
			{/each}
		</Stack>
	</section>

	{#if owner}
		<section>
			<Heading level={2} size="xl">Invite someone</Heading>
			<form {...invite.enhance(act())} class="row">
				<input type="hidden" name={field(invite, 'hid')} value={hid} />
				<Input name={field(invite, 'email')} type="email" label="Email address" required />
				<Select name={field(invite, 'role')} label="Role" options={roles} bind:value={inviteRole} />
				<div class="fixed"><Button type="submit">Invite</Button></div>
			</form>
		</section>
	{/if}
</Stack>
