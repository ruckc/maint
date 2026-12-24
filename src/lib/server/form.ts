import { fail } from '@sveltejs/kit';

/** Small typed readers for FormData posted by the app's forms. */
export const text = (fd: FormData, name: string, max = 500): string | null => {
	const v = fd.get(name);
	return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
};
export const number = (fd: FormData, name: string): number | null => {
	const v = text(fd, name);
	if (v == null) return null;
	const n = Number(v.replaceAll(',', ''));
	return Number.isFinite(n) ? n : null;
};
/** A money amount typed in dollars, stored as whole cents. */
export const cents = (fd: FormData, name: string): number | null => {
	const n = number(fd, name);
	return n == null || n < 0 ? null : Math.round(n * 100);
};
export const date = (fd: FormData, name: string): string | null => {
	const v = text(fd, name);
	return v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
};
export const oneOf = <T extends string>(
	fd: FormData,
	name: string,
	allowed: readonly T[],
	fallback: T
): T => {
	const v = text(fd, name);
	return allowed.includes(v as T) ? (v as T) : fallback;
};
export const invalid = (message: string) => fail(400, { error: message });
