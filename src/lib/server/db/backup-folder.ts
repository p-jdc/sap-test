// The folder of the database backups, as the system resolved it when the app started. Kept here
// for the run boundary, which hides it from tests: asking the folder itself for each session
// would hold the app whenever a network share does not answer.
let folder: string | null = null;

/** The backup folder in use, or null when backups are off. */
export const backupFolderInUse = (): string | null => folder;

/** Called when the backups start, with the folder's resolved path. */
export function useBackupFolder(real: string | null): void {
	folder = real;
}
