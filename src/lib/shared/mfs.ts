// What the MFS PLC emulator (sap-tests/mfs) reports over its control API, checked on arrival: the emulator is
// a separate process (later a separate service), so its answers are outside data like any other.
import { z } from 'zod';

const Position = z.object({ x: z.number(), y: z.number() });

/**
 * What happens to the next telegram(s) of a type that a PLC sends (sap-tests/mfs/channel.mts, FaultRuleSchema).
 * `name` checks a telegram's type and its field names, `value` a field's value.
 */
const faultRule = (name: z.ZodString, value: z.ZodString) => {
	const values = z.record(name, value);
	const base = {
		type: name,
		/** Only telegrams whose fields have these values. */
		fields: values.optional(),
		/** How many matching telegrams the rule still acts on. */
		times: z.number().int().positive().max(10_000).optional(),
		/** Given by the Mock PLC: names the rule among its rules. */
		id: z.number().optional()
	};
	return z.discriminatedUnion('action', [
		z.object({ ...base, action: z.literal('drop') }),
		z.object({
			...base,
			action: z.literal('delay'),
			delayMs: z.number().int().positive().max(600_000)
		}),
		z.object({ ...base, action: z.literal('duplicate'), sameSeq: z.boolean().optional() }),
		z.object({ ...base, action: z.literal('change'), set: values })
	]);
};
/**
 * A rule as the Mock PLC reports it. No limits on its texts: the Mock PLC has none, and a rule set elsewhere (a
 * scenario, a test) that this refused would fail the whole state, and with it the page.
 */
const MfsFaultRuleSchema = faultRule(z.string(), z.string());
/**
 * A rule entered in the app. The Mock PLC checks it against its telegram layout; the limits here only keep it
 * small. It gets its id from the Mock PLC.
 */
export const NewFaultRuleSchema = faultRule(z.string().min(1).max(40), z.string().max(200));
export type MfsFaultRule = z.infer<typeof MfsFaultRuleSchema>;

/** A rule in words: "The next 3 WTCO telegrams with hu = 300001 are sent with result = ERR". */
export function describeFaultRule(rule: MfsFaultRule): string {
	const times = rule.times ?? 1;
	const only = Object.entries(rule.fields ?? {})
		.map(([name, value]) => `${name} = ${value}`)
		.join(', ');
	const which = `${times === 1 ? 'The next' : `The next ${times}`} ${rule.type} ${times === 1 ? 'telegram' : 'telegrams'}${only ? ` with ${only}` : ''}`;
	const one = times === 1;
	if (rule.action === 'drop') return `${which} ${one ? 'is' : 'are'} not sent`;
	if (rule.action === 'delay')
		return `${which} ${one ? 'is' : 'are'} sent ${rule.delayMs / 1000} s late`;
	if (rule.action === 'duplicate')
		return `${which} ${one ? 'is' : 'are'} sent twice${rule.sameSeq ? ', as a repeat' : ''}`;
	const set = Object.entries(rule.set)
		.map(([name, value]) => `${name} = ${value}`)
		.join(', ');
	return `${which} ${one ? 'is' : 'are'} sent with ${set}`;
}

export const MfsSetupSchema = z.object({
	name: z.string(),
	description: z.string(),
	interfaceType: z.string(),
	ewm: z.string(),
	plcs: z.array(z.object({ id: z.string(), description: z.string() })),
	points: z.array(z.object({ id: z.string(), role: z.string() })),
	devices: z.array(
		z.object({
			id: z.string(),
			type: z.string(),
			plc: z.string(),
			from: z.string().optional(),
			to: z.string().optional(),
			point: z.string().optional(),
			stops: z.array(z.string()).optional(),
			aisle: z.string().optional(),
			infeed: z.string().optional(),
			outfeed: z.string().optional(),
			stacks: z.number().optional(),
			levels: z.number().optional(),
			automatic: z.boolean().optional()
		})
	),
	view: z
		.object({
			width: z.number(),
			height: z.number(),
			points: z.record(z.string(), Position),
			racks: z.record(z.string(), Position),
			rails: z.record(z.string(), z.object({ y: z.number() })).optional()
		})
		.optional(),
	/**
	 * The telegrams a PLC sends to EWM, which fault rules can act on: type and field names as in the telegram
	 * layout, and the field that carries the result with the codes the layout knows. Missing on an older Mock PLC.
	 */
	sends: z
		.array(
			z.object({
				kind: z.enum(['confirmation', 'scan', 'status']),
				type: z.string(),
				fields: z.array(z.string()),
				codeField: z.string().optional(),
				codes: z.array(z.string())
			})
		)
		.optional()
});

/** A telegram type a PLC sends, as a fault rule can name it, with every kind of message the layout sends with it. */
export type TelegramChoice = {
	type: string;
	kinds: ('confirmation' | 'scan' | 'status')[];
	fields: string[];
	/** The codes the layout knows, by the field that carries them. */
	codes: Record<string, string[]>;
};

/**
 * The telegram types a fault rule can name, one entry each. A rule names a type, not a kind of message: where a
 * layout sends two kinds with one type, a rule acts on both, so they are one choice.
 */
export function telegramChoices(sends: NonNullable<MfsSetup['sends']>): TelegramChoice[] {
	const choices = new Map<string, TelegramChoice>();
	for (const sent of sends) {
		const choice = choices.get(sent.type) ?? {
			type: sent.type,
			kinds: [],
			fields: sent.fields,
			codes: {}
		};
		choice.kinds.push(sent.kind);
		const field = sent.codeField;
		if (field) {
			// The field name comes from the PLC's layout: a computed key in a literal stays an own property,
			// even `__proto__`.
			const before = Object.hasOwn(choice.codes, field) ? choice.codes[field] : undefined;
			choice.codes = { ...choice.codes, [field]: [...new Set([...(before ?? []), ...sent.codes])] };
		}
		choices.set(sent.type, choice);
	}
	return [...choices.values()];
}

const MfsHuSchema = z.object({
	hu: z.string(),
	at: z.string().optional(),
	moving: z.object({ device: z.string(), src: z.string(), dst: z.string() }).optional(),
	left: z.boolean(),
	script: z.object({ idPoint: z.string().optional(), binOccupied: z.boolean().optional() }),
	path: z.array(z.string())
});

export const MfsStateSchema = z.object({
	setup: z.string(),
	plcs: z.array(
		z.object({
			id: z.string(),
			port: z.number(),
			connected: z.boolean(),
			lastLifeAt: z.number(),
			faults: z.object({
				dropAcks: z.number().optional(),
				stopLife: z.boolean().optional(),
				/** Fault rules not used up yet, in the order they are tried. */
				rules: z.array(MfsFaultRuleSchema).optional()
			})
		})
	),
	devices: z.array(
		z.object({
			id: z.string(),
			type: z.string(),
			plc: z.string(),
			status: z.enum(['UP', 'DOWN']),
			active: z.number(),
			queued: z.number()
		})
	),
	hus: z.array(MfsHuSchema)
});

/**
 * Telegram and event texts carry what a peer on a PLC port sent. The Mock PLC cuts them short (channel.mts);
 * the limit here holds for one that does not, since every entry goes on to each open page. A longer text is
 * cut, not refused: one refused entry would fail the whole answer, again at every poll.
 */
const text = z.string().transform((value) => (value.length > 2000 ? value.slice(0, 2000) : value));

export const MfsTelegramSchema = z.object({
	n: z.number(),
	at: z.number(),
	channel: text,
	from: text,
	to: text,
	type: text,
	seq: text,
	fields: z.record(text, text),
	note: text.optional(),
	/** Acknowledgements and life telegrams. */
	technical: z.boolean().optional()
});

export const MfsEventSchema = z.object({
	n: z.number(),
	at: z.number(),
	text,
	/** What happened, as the Mock PLC names it (`task-refused`, …); missing from a Mock PLC older than the app. */
	kind: text.optional(),
	/** `UP` or `DOWN`, for a device-status event. */
	status: text.optional(),
	hu: text.optional(),
	device: text.optional()
});

/** Went wrong: a task, report or telegram is lost or refused, and nothing recovers it by itself. */
export const PROBLEM_EVENTS = [
	'task-refused',
	'telegram-given-up',
	'telegrams-dropped',
	'telegram-not-sent',
	'no-telegram'
] as const;
/** Out of the ordinary, but recovered or handled: a connection lost and made again, a task sent again. */
export const WARNING_EVENTS = [
	'ewm-disconnected',
	'connection-refused',
	'connection-replaced',
	'connection-dropped',
	'telegrams-kept',
	'telegram-ignored',
	'task-repeated',
	'bin-occupied'
] as const;
const PROBLEMS = new Set<string>(PROBLEM_EVENTS);
const WARNINGS = new Set<string>(WARNING_EVENTS);

/** How the page marks an event: a problem, a warning, or not at all. */
export function eventTone(
	event: Pick<MfsEvent, 'kind' | 'status'>
): 'Negative' | 'Critical' | undefined {
	if (!event.kind) return undefined;
	if (PROBLEMS.has(event.kind)) return 'Negative';
	if (WARNINGS.has(event.kind)) return 'Critical';
	if (event.kind === 'device-status' && event.status === 'DOWN') return 'Critical';
	return undefined;
}

/**
 * The problems and warnings of the current run, for the header of the event list: counted from the last reset
 * (every demo scenario starts with one), over all events kept, not only those shown. Empty when there are none.
 */
export function troubleSummary(events: readonly Pick<MfsEvent, 'kind' | 'status'>[]): string {
	const reset = events.findLastIndex((event) => event.kind === 'reset');
	const tones = events.slice(reset + 1).map((event) => eventTone(event));
	const problems = tones.filter((tone) => tone === 'Negative').length;
	const warnings = tones.filter((tone) => tone === 'Critical').length;
	const counts = [
		problems > 0 && `${problems} problem${problems === 1 ? '' : 's'}`,
		warnings > 0 && `${warnings} warning${warnings === 1 ? '' : 's'}`
	].filter(Boolean);
	if (counts.length === 0) return '';
	return ` · ${counts.join(', ')}${reset >= 0 ? ' since the last reset' : ''}`;
}

export const EwmStateSchema = z.object({
	hus: z.array(
		z.object({
			hu: z.string(),
			status: z.string(),
			location: z.string(),
			bin: z.string().optional(),
			path: z.array(z.string()),
			scan: z.string().optional(),
			error: z.string().optional()
		})
	),
	tasks: z.array(
		z.object({
			tanum: z.string(),
			hu: z.string(),
			src: z.string(),
			dst: z.string(),
			plc: z.string(),
			status: z.string(),
			result: z.string().optional()
		})
	)
});

/** A scenario as listed for choosing: from the scenario files, or from the running Mock PLC. */
export const MfsScenarioInfoSchema = z.object({
	name: z.string(),
	title: z.string(),
	description: z.string(),
	setup: z.string(),
	modes: z.array(z.enum(['demo', 'ewm'])),
	/** The HUs that enter in the scenario, by their names (A, B, …); only when listed by the Mock PLC. */
	hus: z.array(z.string()).optional(),
	/** Whether a run needs a number for each of those HUs (a Mock PLC without the simulated EWM). */
	needsHuNumbers: z.boolean().optional(),
	/** Reference errors against the running setup (only when listed by the Mock PLC). */
	problems: z.array(z.string()).optional()
});

export const MfsScenarioRunSchema = z.object({
	scenario: z.string(),
	title: z.string(),
	status: z.enum(['running', 'paused', 'passed', 'failed', 'stopped']),
	steps: z.array(
		z.object({
			title: z.string(),
			status: z.enum(['pending', 'running', 'done', 'failed', 'skipped']),
			detail: z.string().optional()
		})
	),
	checks: z.array(z.object({ title: z.string(), ok: z.boolean(), detail: z.string().optional() })),
	hus: z.record(z.string(), z.string()),
	startedAt: z.string(),
	finishedAt: z.string().optional(),
	error: z.string().optional(),
	/**
	 * Whether this app started the run. A Mock PLC lets only the one who started a scenario pause or stop it;
	 * someone else's (a test's, or this app's before it was restarted) can only be stopped by force.
	 */
	own: z.boolean().optional()
});

export type MfsScenarioInfo = z.infer<typeof MfsScenarioInfoSchema>;
export type MfsScenarioRun = z.infer<typeof MfsScenarioRunSchema>;
export type MfsSetup = z.infer<typeof MfsSetupSchema>;
export type MfsState = z.infer<typeof MfsStateSchema>;
export type MfsTelegram = z.infer<typeof MfsTelegramSchema>;
export type MfsEvent = z.infer<typeof MfsEventSchema>;
type EwmState = z.infer<typeof EwmStateSchema>;

/** `demo`: the fake EWM runs inside the emulator. `ewm`: the emulator waits for a real EWM to connect. */
export type MfsMode = 'demo' | 'ewm';

export type MfsStatus = {
	running: boolean;
	/** Started elsewhere (MFS_EMULATOR_URL): the app only watches and controls it. */
	external: boolean;
	setup?: string;
	mode?: MfsMode;
	speed?: number;
	startedAt?: string;
	/** Why the last start failed or the emulator stopped unexpectedly. */
	error?: string;
};

/** One live update for the MFS page. */
export type MfsSnapshot = {
	status: MfsStatus;
	setup?: MfsSetup;
	state?: MfsState;
	ewm?: EwmState;
	/** The scenarios the running Mock PLC can run, and the current or last scenario run. */
	scenarios?: MfsScenarioInfo[];
	run?: MfsScenarioRun | null;
	telegrams: MfsTelegram[];
	events: MfsEvent[];
};
