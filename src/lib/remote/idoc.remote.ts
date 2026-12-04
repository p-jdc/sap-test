import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { IDOC_SAP_SYSTEMS } from '#lib/shared/idoc.js';
import {
	clearInbox,
	clearSent,
	listSamples,
	PARTNER,
	rawRequest,
	SAMPLE_NAME,
	sendSample,
	sendSampleToSap,
	sendsIntoSap,
	sentSummary,
	setPartnerReply,
	startReceiver,
	stopReceiver,
	watchIdoc
} from '#lib/server/idoc.js';

const partnerName = z
	.string()
	.trim()
	.regex(PARTNER, 'Partner names have up to 40 letters, digits, dots, dashes or underscores');

/** Runs an action against the receiver; its refusal (not running, bad input, …) reaches the page as a 409. */
async function act<T>(action: () => Promise<T>): Promise<T> {
	try {
		return await action();
	} catch (e) {
		// `error` throws; the return only tells the linter that nothing comes after it.
		return error(409, e instanceof Error ? e.message : String(e));
	}
}

export const watchIdocLive = query.live(() => watchIdoc());

export const getIdocSamples = query(() => listSamples());

export const getRawIdoc = query(z.number().int().positive(), (seq) => act(() => rawRequest(seq)));

// The receiver is one for everyone, and it holds the logins for SAP: an admin starts and stops it.
export const startIdocReceiver = command(async () => {
	requireAdmin();
	await act(() => startReceiver());
	await recordActivity('Started the IDoc receiver');
});

export const stopIdocReceiver = command(async () => {
	requireAdmin();
	const stopped = stopReceiver();
	if (stopped) await recordActivity('Stopped the IDoc receiver');
	return { stopped };
});

export const clearIdocInbox = command(async () => {
	await act(() => clearInbox());
	await recordActivity('Cleared the IDoc inbox');
});

/** How the receiver answers a partner's IDocs, for everyone using it, until it is set back. */
export const setIdocReply = command(
	z.object({
		partner: partnerName,
		reply: z
			.discriminatedUnion('mode', [
				z.object({ mode: z.literal('accept') }),
				z.object({
					mode: z.literal('reject'),
					status: z.number().int().min(400).max(599),
					message: z.string().trim().min(1).max(500)
				}),
				z.object({ mode: z.literal('slow'), delayMs: z.number().int().min(1).max(300_000) })
			])
			.nullable()
	}),
	async ({ partner, reply }) => {
		const inEffect = reply?.mode === 'accept' ? null : reply;
		await act(() => setPartnerReply(partner, inEffect));
		await recordActivity(
			'Set an IDoc partner’s reply',
			`${partner}: ${inEffect?.mode ?? 'accept'}`
		);
	}
);

/** Posts a sample IDoc to the receiver in SAP's place, for trying it without an SAP system. */
export const sendIdocSample = command(
	z.object({ name: z.string().regex(SAMPLE_NAME), partner: partnerName }),
	({ name, partner }) => act(() => sendSample(name, partner))
);

/**
 * Sends a sample IDoc into SAP through the receiver, in CPI's place. Into an SAP system only an admin may: it
 * creates documents there under the receiver's login, as any partner that login may post for. Into a stand-in
 * for SAP everyone may.
 */
export const sendIdocSampleToSap = command(
	z.object({ name: z.string().regex(SAMPLE_NAME), to: z.enum(IDOC_SAP_SYSTEMS) }),
	async ({ name, to }) => {
		const intoSap = await act(() => sendsIntoSap(to));
		if (intoSap) requireAdmin();
		// Without the admin check the send is marked for a stand-in only, and the receiver refuses it if an SAP
		// system would take it: the answer to the question above and the send are two requests.
		const sent = await act(() => sendSampleToSap(name, to, !intoSap));
		// Who did it belongs in the activity log, like starting a run; and what went out, since the sample can be
		// changed or deleted afterwards.
		await recordActivity(
			sent.standIn ? 'Sent an IDoc to the stand-in for SAP' : 'Sent an IDoc into SAP',
			`${name} to ${to}: ${sent.result.ok ? 'taken' : `refused (${sent.result.status})`}; ${sentSummary(sent)}`
		);
		return sent;
	}
);

export const clearSentIdocs = command(async () => {
	await act(() => clearSent());
	await recordActivity('Cleared the list of sent IDocs');
});
