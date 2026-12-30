import type { RequestHandler } from './$types';
import { redirect } from '@sveltejs/kit';

/** Spaces used to be called households and live under /h; old links keep working. */
export const GET: RequestHandler = ({ params }) => redirect(308, `/s/${params.rest}`);
