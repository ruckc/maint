import { toasts } from '@ruckc/truss-ui';

type Outcome = { warning?: string; alert?: string; saved?: boolean } | void | undefined;
type Submitting = {
	submit(): Promise<boolean>;
	readonly element: HTMLFormElement;
	readonly result?: unknown;
	fields: { allIssues(): { message: string }[] | undefined };
};

/**
 * What every form does around its submission: problems and warnings become toasts, and a form
 * that succeeded is cleared. `done` runs after success, e.g. to remount stateful inputs.
 */
export const act =
	(opts: { keep?: boolean; done?: () => void } = {}) =>
	async (form: Submitting) => {
		let ok: boolean;
		try {
			ok = await form.submit();
		} catch {
			toasts.danger('Something went wrong. Try again.');
			return;
		}
		if (!ok) {
			toasts.danger(
				form.fields
					.allIssues()
					?.map((i) => i.message)
					.join(' ') || 'That could not be saved.'
			);
			return;
		}
		const r = form.result as Outcome;
		if (r?.alert) toasts.warning(r.alert, 0);
		if (r?.warning) toasts.warning(r.warning, 0);
		if (r?.saved) toasts.success('Saved.');
		if (!opts.keep && form.element.isConnected) form.element.reset();
		opts.done?.();
	};

/**
 * The `name` attribute of a remote form's field. SvelteKit ties each field to its form, so a
 * bare `name="title"` is rejected; this gives the name the form expects.
 */
export const field = (form: { fields: unknown }, key: string, multiple = false): string =>
	(form.fields as Record<string, { as(type: string): { name: string } }>)[key].as(
		multiple ? 'file multiple' : 'text'
	).name;
