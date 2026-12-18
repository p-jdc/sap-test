import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity } from '#lib/server/auth/access.js';
import {
	mayStopRecording,
	recorderState,
	startRecording,
	stopRecording
} from '#lib/server/recorder.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

export const getRecorder = query(() => recorderState());

export const startRecorder = command(
	z.object({
		folder: z.string().min(1).max(200),
		name: z.string().min(1).max(80),
		// A web address only: the recorder's browser opens it on the app's computer.
		url: z
			.url({ protocol: /^https?$/, error: 'The start URL must start with https:// or http://.' })
			.optional()
			.or(z.literal('')),
		noLogin: z.boolean().optional()
	}),
	async (input) => {
		// Recording is everyone's daily work: whoever is signed in may start one. It is noted in the
		// activity log, and only they or an admin may stop it.
		// The browser opens on the app's computer: a member records on the system's own address, and
		// only an admin (or anyone with sign-in off) may send it elsewhere.
		const user = currentUser();
		const result = await startRecording({
			...input,
			url: input.url || undefined,
			ownAddressOnly: !isAdmin(),
			...(user ? { by: { id: user.id, name: user.name, email: user.email } } : {})
		});
		if (!result.ok) error(result.refused ? 403 : 400, result.error);
		await recordActivity({ key: 'recordingStarted', file: result.file });
		await getRecorder().refresh();
		return { file: result.file };
	}
);

export const stopRecorder = command(async () => {
	const { status, file, startedBy } = recorderState();
	if (!mayStopRecording(currentUser()))
		error(403, texts(requestLang()).server.commands.onlyStarter(startedBy));
	stopRecording();
	if (status === 'recording')
		await recordActivity({ key: 'recordingStopped', ...(file ? { file } : {}) });
	await getRecorder().refresh();
});
