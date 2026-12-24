import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';
import { endSession } from '#lib/server/auth.ts';

export const POST: RequestHandler = async ({ cookies }) => {
	await endSession(cookies);
	redirect(303, '/');
};
