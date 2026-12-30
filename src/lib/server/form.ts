import * as v from 'valibot';

/**
 * Field schemas for the app's remote forms. A form posts every field as text, so each schema
 * accepts a missing or blank value and turns it into a typed, bounded value (or null).
 */
const raw = v.optional(v.string(), '');

export const text = (max = 500) =>
	v.pipe(
		raw,
		v.transform((s) => s.trim().slice(0, max) || null)
	);
export const number = v.pipe(
	raw,
	v.transform((s) => {
		const t = s.trim().replaceAll(',', '');
		const n = Number(t);
		return t && Number.isFinite(n) ? n : null;
	})
);
/** A money amount typed in dollars, stored as whole cents. */
export const cents = v.pipe(
	number,
	v.transform((n) => (n == null || n < 0 ? null : Math.round(n * 100)))
);
export const date = v.pipe(
	raw,
	v.transform((s) => (/^\d{4}-\d{2}-\d{2}/.test(s.trim()) ? s.trim().slice(0, 10) : null))
);
export const oneOf = <T extends string>(allowed: readonly T[], fallback: T) =>
	v.pipe(
		raw,
		v.transform((s) => (allowed.includes(s.trim() as T) ? (s.trim() as T) : fallback))
	);
/** A checkbox or hidden marker: present and non-blank means on. */
export const flag = v.pipe(
	raw,
	v.transform((s) => !!s.trim())
);
/** The id of a row the form acts on. */
export const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
export const optionalId = v.pipe(
	raw,
	v.transform((s) => s.trim().slice(0, 64) || null)
);
/** Files from `<input type="file" name="files[]" multiple>`; empty selections are dropped. */
export const files = v.pipe(
	v.optional(v.array(v.file()), []),
	v.transform((list) => list.filter((f) => f.size > 0))
);
