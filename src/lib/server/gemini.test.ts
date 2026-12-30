import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ env: {} }));
const { extractJson, parseProposals } = await import('./gemini');

describe('extractJson', () => {
	it('reads fenced JSON surrounded by prose', () => {
		expect(extractJson('Here you go:\n```json\n{"a": 1}\n```\nDone.')).toEqual({ a: 1 });
	});
	it('rejects text without JSON', () => expect(() => extractJson('sorry')).toThrow());
});

describe('parseProposals', () => {
	it('lists a page cited twice once', () => {
		const item = { title: 'Change oil', interval_months: 6 };
		const twice = [
			{ url: 'https://example.com/m', title: 'Manual' },
			{ url: 'https://example.com/m', title: 'Manual, page 2' }
		];
		expect(
			parseProposals({ items: [{ ...item, sources: twice }] }, []).items[0].sources
		).toHaveLength(1);
		expect(parseProposals({ items: [item] }, twice).items[0].sources).toHaveLength(1);
	});
	it('keeps valid items and drops unusable or unsafe data', () => {
		const { items } = parseProposals(
			{
				items: [
					{
						title: 'Change oil',
						interval_months: 6.4,
						usage_interval: 5000,
						usage_unit: 'mi',
						confidence: 'high',
						sources: [
							{ url: 'https://example.com/m', title: 'Manual' },
							{ url: 'javascript:alert(1)' },
							'not-an-object'
						]
					},
					{ title: 'No interval' },
					{ title: '', interval_months: 3 },
					{
						title: 'Rotate tires',
						interval_months: -1,
						usage_interval: 7500,
						confidence: 'certain'
					}
				]
			},
			[{ url: 'https://ground.example/', title: 'Grounding' }]
		);
		expect(items).toHaveLength(2);
		expect(items[0]).toMatchObject({
			interval_months: 6,
			usage_unit: 'mi',
			confidence: 'high',
			sources: [{ url: 'https://example.com/m', title: 'Manual' }]
		});
		expect(items[1]).toMatchObject({
			interval_months: null,
			usage_interval: 7500,
			confidence: 'low',
			sources: [{ title: 'Grounding' }]
		});
	});
});
