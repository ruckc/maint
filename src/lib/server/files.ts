import { env } from 'cloudflare:workers';
import { insert, newId, now } from './db';
import { EXTRACTABLE, EXTRACT_MAX_BYTES, extractDocument } from './gemini';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Stores an upload in R2 and records it. With `extract`, Gemini reads it and the fields are kept for the user to confirm. */
export async function storeFile(
	file: File,
	o: {
		householdId: string;
		assetId: string;
		kind: string;
		userId: string;
		serviceRecordId?: string | null;
		extract?: boolean;
	}
): Promise<{ id: string; extractError?: string }> {
	if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name} is larger than 25 MB`);
	const id = newId();
	const key = `${o.householdId}/${id}`;
	const bytes = await file.arrayBuffer();
	const contentType = file.type || 'application/octet-stream';
	await env.FILES.put(key, bytes, { httpMetadata: { contentType } });
	let extracted: string | null = null;
	let extractError: string | undefined;
	if (o.extract && EXTRACTABLE.test(contentType) && file.size <= EXTRACT_MAX_BYTES) {
		try {
			extracted = JSON.stringify(await extractDocument(bytes, contentType));
		} catch (e) {
			extractError = e instanceof Error ? e.message : 'Could not read the document';
		}
	}
	await insert('documents', {
		id,
		household_id: o.householdId,
		asset_id: o.assetId,
		service_record_id: o.serviceRecordId,
		kind: o.kind,
		filename: file.name.slice(0, 200) || 'upload',
		content_type: contentType,
		size: file.size,
		r2_key: key,
		extracted,
		user_id: o.userId,
		created_at: now()
	});
	return { id, extractError };
}

export const uploads = (fd: FormData, name = 'files') =>
	fd.getAll(name).filter((f): f is File => f instanceof File && f.size > 0);
