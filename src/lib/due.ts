import { formatRRule, nextOccurrences, occurrences, parseRRule } from '@ruckc/truss-ui/rrule';

/** The parts of a schedule that decide when it is next due. */
export type DueInput = {
	rrule: string | null;
	/**
	 * 'completion': the interval restarts when the job is done (oil change: 6 months after the last one).
	 * 'calendar': the rule's dates are fixed (winterize every October), whenever the last one was done.
	 */
	anchor?: 'completion' | 'calendar' | null;
	every_value: number | null;
	next_due_at: string | null;
	next_due_value: number | null;
};

/**
 * First occurrence of the rule strictly after `after`. Completing a job early must not make the
 * same occurrence due again, so callers pass the later of "completed at" and "was due at".
 */
export function nextOccurrence(rrule: string, after: Date): string | null {
	const [next] = nextOccurrences(rrule, { count: 1, after });
	return next ? next.toISOString() : null;
}

/** The same cadence restarted on the day `doneAt` falls on in the rule's time zone, keeping its time of day. */
export function reanchor(rrule: string, doneAt: Date): string {
	const rule = parseRRule(rrule);
	const date = new Intl.DateTimeFormat('en-CA', {
		timeZone: rule.tzid,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).format(doneAt);
	// Weekday, day-of-month and month parts would pin the old dates; without them they follow the new start.
	return formatRRule({
		...rule,
		dtstart: `${date}T${rule.dtstart.slice(11)}`,
		byDay: undefined,
		byMonthDay: undefined,
		byMonth: undefined,
		count: undefined
	});
}

/** One full interval after the rule's own start: when a job that was just done (or just scheduled) is next due. */
export function intervalAfterStart(rrule: string): string | null {
	const [start] = occurrences(rrule);
	return start ? nextOccurrence(rrule, start) : null;
}

/** What a schedule's due state becomes once the job is done at `doneAt` with the metric at `doneValue`. */
export function advance(s: DueInput, doneAt: Date, doneValue: number | null) {
	let rrule = s.rrule;
	let next_due_at: string | null = null;
	if (rrule && s.anchor !== 'calendar') {
		rrule = reanchor(rrule, doneAt);
		next_due_at = intervalAfterStart(rrule);
	} else if (rrule) {
		const wasDue = s.next_due_at ? new Date(s.next_due_at) : null;
		next_due_at = nextOccurrence(rrule, wasDue && wasDue > doneAt ? wasDue : doneAt);
	}
	return {
		rrule,
		last_done_at: doneAt.toISOString(),
		last_done_value: doneValue,
		next_due_at,
		next_due_value: s.every_value != null && doneValue != null ? doneValue + s.every_value : null
	};
}

export type DueState = 'overdue' | 'due-soon' | 'upcoming' | 'unscheduled';

/** How urgent a schedule is, given the clock and the latest reading of its metric. */
export function dueState(
	s: DueInput,
	nowAt: Date,
	latestValue: number | null,
	soonDays = 14
): DueState {
	const usageDue =
		s.next_due_value != null && latestValue != null && latestValue >= s.next_due_value;
	if (usageDue) return 'overdue';
	if (s.next_due_at) {
		const ms = new Date(s.next_due_at).getTime() - nowAt.getTime();
		if (ms < 0) return 'overdue';
		if (ms < soonDays * 86400_000) return 'due-soon';
		return 'upcoming';
	}
	return s.next_due_value != null ? 'upcoming' : 'unscheduled';
}

/**
 * An RFC 5545 rule that repeats every `months` months from `start` (a wall-clock date in `tzid`) at 09:00.
 * Whole years are written as a yearly rule, so "every 12 months" reads and edits as "yearly".
 */
export function monthlyRule(months: number, tzid: string, start: Date): string {
	const p = new Intl.DateTimeFormat('en-CA', {
		timeZone: tzid,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).format(start);
	const n = Math.max(1, Math.round(months));
	const yearly = n % 12 === 0;
	const interval = yearly ? n / 12 : n;
	return formatRRule({
		dtstart: `${p}T09:00:00`,
		tzid,
		freq: yearly ? 'YEARLY' : 'MONTHLY',
		// An interval of 1 is the default and is left out of the text.
		interval: interval === 1 ? undefined : interval
	});
}
