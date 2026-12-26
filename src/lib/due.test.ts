import { describe, expect, it } from 'vitest';
import { advance, dueState, intervalAfterStart, monthlyRule, nextOccurrence } from './due';

const rule = 'DTSTART;TZID=America/New_York:20260101T090000\nRRULE:FREQ=MONTHLY;INTERVAL=6';

describe('nextOccurrence', () => {
	it('finds the first occurrence strictly after a date', () => {
		expect(nextOccurrence(rule, new Date('2026-02-15T00:00:00Z'))).toBe('2026-07-01T13:00:00.000Z');
	});
});

describe('advance', () => {
	const base = {
		rrule: rule,
		every_value: 5000,
		next_due_at: '2026-07-01T13:00:00.000Z',
		next_due_value: 45000
	};

	describe('calendar anchored', () => {
		const cal = { ...base, anchor: 'calendar' as const };
		it('skips the occurrence that was completed early', () => {
			const a = advance(cal, new Date('2026-06-20T12:00:00Z'), 44000);
			expect(a.next_due_at).toBe('2027-01-01T14:00:00.000Z');
			expect(a.next_due_value).toBe(49000);
			expect(a.rrule).toBe(rule);
		});
		it('moves to the next occurrence after a late completion', () => {
			const a = advance(cal, new Date('2026-08-15T12:00:00Z'), null);
			expect(a.next_due_at).toBe('2027-01-01T14:00:00.000Z');
			expect(a.next_due_value).toBeNull();
		});
	});

	describe('completion anchored (the default)', () => {
		it('restarts the interval from the day the job was done', () => {
			const a = advance(base, new Date('2026-08-15T12:00:00Z'), 46000);
			expect(a.rrule).toBe(
				'DTSTART;TZID=America/New_York:20260815T090000\nRRULE:FREQ=MONTHLY;INTERVAL=6'
			);
			expect(a.next_due_at).toBe('2027-02-15T14:00:00.000Z');
			expect(a.next_due_value).toBe(51000);
		});
		it('uses the local date in the rule time zone', () => {
			// 02:00 UTC on the 16th is still the 15th in New York.
			const a = advance(base, new Date('2026-08-16T02:00:00Z'), null);
			expect(a.next_due_at).toBe('2027-02-15T14:00:00.000Z');
		});
		it('drops day pins so the new start decides the day', () => {
			const pinned = {
				...base,
				rrule: 'DTSTART;TZID=UTC:20260101T090000\nRRULE:FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1'
			};
			expect(advance(pinned, new Date('2026-03-10T12:00:00Z'), null).next_due_at).toBe(
				'2026-06-10T09:00:00.000Z'
			);
		});
	});

	it('handles usage-only schedules', () => {
		const a = advance(
			{ rrule: null, every_value: 50, next_due_at: null, next_due_value: 100 },
			new Date(),
			104
		);
		expect(a).toMatchObject({ rrule: null, next_due_at: null, next_due_value: 154 });
	});
});

describe('intervalAfterStart', () => {
	it('is one interval after the start, never the start itself', () => {
		expect(intervalAfterStart(rule)).toBe('2026-07-01T13:00:00.000Z');
	});
});

describe('dueState', () => {
	const at = new Date('2026-06-25T00:00:00Z');
	const s = {
		rrule: rule,
		every_value: 5000,
		next_due_at: '2026-07-01T13:00:00.000Z',
		next_due_value: 45000
	};
	it('is due soon inside the window', () => expect(dueState(s, at, 40000)).toBe('due-soon'));
	it('is overdue once the reading passes the threshold', () =>
		expect(dueState(s, at, 45000)).toBe('overdue'));
	it('is overdue after the date', () =>
		expect(dueState(s, new Date('2026-07-02T00:00:00Z'), null)).toBe('overdue'));
	it('is upcoming far out', () =>
		expect(dueState(s, new Date('2026-03-01T00:00:00Z'), null)).toBe('upcoming'));
});

describe('monthlyRule', () => {
	const start = new Date('2026-12-24T18:00:00Z');
	it('writes whole years as a yearly rule', () => {
		expect(monthlyRule(12, 'America/Chicago', start)).toBe(
			'DTSTART;TZID=America/Chicago:20261224T090000\nRRULE:FREQ=YEARLY'
		);
		expect(monthlyRule(24, 'UTC', start)).toBe(
			'DTSTART:20261224T090000Z\nRRULE:FREQ=YEARLY;INTERVAL=2'
		);
	});
	it('keeps other intervals monthly', () => {
		expect(monthlyRule(6, 'UTC', start)).toBe(
			'DTSTART:20261224T090000Z\nRRULE:FREQ=MONTHLY;INTERVAL=6'
		);
	});
	it('is first due one year after the start', () => {
		expect(intervalAfterStart(monthlyRule(12, 'UTC', start))).toBe('2027-12-24T09:00:00.000Z');
	});
});

describe('yearly rules', () => {
	const october = 'DTSTART;TZID=UTC:20261015T090000\nRRULE:FREQ=YEARLY;BYMONTH=10;BYMONTHDAY=15';
	it('calendar anchored: stays on its month whenever the job was done', () => {
		const a = advance(
			{
				rrule: october,
				anchor: 'calendar',
				every_value: null,
				next_due_at: '2027-10-15T09:00:00.000Z',
				next_due_value: null
			},
			new Date('2027-11-20T12:00:00Z'),
			null
		);
		expect(a.next_due_at).toBe('2028-10-15T09:00:00.000Z');
	});
	it('completion anchored: a year after it was done, dropping the month pin', () => {
		const a = advance(
			{
				rrule: october,
				every_value: null,
				next_due_at: '2027-10-15T09:00:00.000Z',
				next_due_value: null
			},
			new Date('2027-11-20T12:00:00Z'),
			null
		);
		expect(a.rrule).toBe('DTSTART:20271120T090000Z\nRRULE:FREQ=YEARLY');
		expect(a.next_due_at).toBe('2028-11-20T09:00:00.000Z');
	});
});
