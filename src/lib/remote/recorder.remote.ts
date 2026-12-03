import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import {
	mayStopRecording,
	recorderState,
	recordingNeedsAdmin,
	startRecording,
	stopRecording
} from '#lib/server/recorder.js';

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
		// The recording browser opens on the app's computer, signed in with the stored SAP login: an
		// admin's to start wherever the app is not one person's local one.
		if (recordingNeedsAdmin()) requireAdmin();
		const user = currentUser();
		const result = await startRecording({
			...input,
			url: input.url || undefined,
			...(user ? { by: { id: user.id, name: user.name } } : {})
		});
		if (!result.ok) error(400, result.error);
		await recordActivity('Started a recording', result.file);
		await getRecorder().refresh();
		return { file: result.file };
	}
);

export const stopRecorder = command(async () => {
	const { status, file, startedBy } = recorderState();
	if (!mayStopRecording(currentUser()))
		error(403, `Only ${startedBy ?? 'who started it'} or an admin can stop this recording.`);
	stopRecording();
	if (status === 'recording') await recordActivity('Stopped a recording', file);
	await getRecorder().refresh();
});
