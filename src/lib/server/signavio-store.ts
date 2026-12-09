import { asc, eq } from 'drizzle-orm';
import { database } from './db/database.js';
import { signavioProcess } from './db/schema.js';
import { processOutline } from './signavio-bpmn.js';
import { compareOutlines, hasChanges } from './signavio-changes.js';
import type {
	ImportedProcess,
	ImportedProcessDetail,
	ProcessChanges,
	ProcessOutline,
	SignavioImportResult,
	SignavioModel
} from '#lib/shared/signavio.js';

// The processes imported from Signavio are kept in the app's database (db/signavio-schema.ts): one
// row per model with the diagram as it was at the import. Signavio stays the source: nothing here
// is edited, and importing a model again replaces its row.

type Row = typeof signavioProcess.$inferSelect;

/**
 * The diagram as the app reads it now. The stored list is what the app read at the import; a later
 * version of the app reads more of the same diagram (descriptions, attributes, data), so a process
 * is read from its stored XML again and needs no new import. The stored list stands in where the
 * XML can no longer be read.
 */
function readNow(row: Pick<Row, 'xml' | 'outline'>): ProcessOutline {
	try {
		return processOutline(row.xml);
	} catch {
		return row.outline;
	}
}

function summary(row: Pick<Row, 'model' | 'importedAt' | 'importedBy' | 'outline' | 'changes'>) {
	const process: ImportedProcess = {
		model: row.model,
		importedAt: row.importedAt.toISOString(),
		steps: row.outline.steps.length,
		tasks: row.outline.steps.filter((s) => s.kind === 'task').length
	};
	if (row.importedBy) process.importedBy = row.importedBy;
	if (row.changes) process.changes = row.changes;
	return process;
}

/** The imported processes, by name as people read it: case and accents do not move a name. */
export function importedProcesses(): ImportedProcess[] {
	return database()
		.select({
			model: signavioProcess.model,
			importedAt: signavioProcess.importedAt,
			importedBy: signavioProcess.importedBy,
			outline: signavioProcess.outline,
			changes: signavioProcess.changes
		})
		.from(signavioProcess)
		.orderBy(asc(signavioProcess.modelId))
		.all()
		.map((row) => summary(row))
		.toSorted((a, b) =>
			a.model.name.localeCompare(b.model.name, undefined, { sensitivity: 'base' })
		);
}

/** The steps of every imported process, by model ID. */
export function importedOutlines(): { id: string; outline: ProcessOutline }[] {
	return database()
		.select({ id: signavioProcess.modelId, outline: signavioProcess.outline })
		.from(signavioProcess)
		.orderBy(asc(signavioProcess.modelId))
		.all();
}

/** One imported process with its steps; undefined when the model was not imported. */
export function importedProcess(modelId: string): ImportedProcessDetail | undefined {
	const row = database()
		.select()
		.from(signavioProcess)
		.where(eq(signavioProcess.modelId, modelId))
		.get();
	return row && { ...summary(row), outline: readNow(row) };
}

/**
 * Stores a model as Signavio has it now, in place of what was imported from it before, and says
 * what changed. The changes of an earlier import stay on record while a later one changes nothing.
 */
export function storeProcess(
	read: { model: SignavioModel; xml: string; outline: ProcessOutline },
	by?: string,
	now: Date = new Date()
): SignavioImportResult {
	return database().transaction((tx) => {
		const before = tx
			.select({
				model: signavioProcess.model,
				xml: signavioProcess.xml,
				outline: signavioProcess.outline,
				changes: signavioProcess.changes
			})
			.from(signavioProcess)
			.where(eq(signavioProcess.modelId, read.model.id))
			.get();
		let changes: ProcessChanges | undefined;
		if (before) {
			// Against the earlier diagram as it is read now, so that what the app has learnt to read
			// since does not show as a change in Signavio.
			changes = compareOutlines(readNow(before), read.outline);
			if (before.model.revision !== undefined) changes.fromRevision = before.model.revision;
			if (read.model.revision !== undefined) changes.toRevision = read.model.revision;
		}
		const kept = changes && hasChanges(changes) ? changes : (before?.changes ?? null);
		const values = {
			name: read.model.name,
			model: read.model,
			importedAt: now,
			importedBy: by ?? null,
			xml: read.xml,
			outline: read.outline,
			changes: kept
		};
		tx.insert(signavioProcess)
			.values({ modelId: read.model.id, ...values })
			.onConflictDoUpdate({ target: signavioProcess.modelId, set: values })
			.run();
		const result: SignavioImportResult = {
			process: summary({ ...values, changes: kept }),
			replaced: before !== undefined
		};
		if (changes) result.changes = changes;
		return result;
	});
}

/** Removes an imported process; false when the model was not imported. */
export function removeProcess(modelId: string): boolean {
	const removed = database()
		.delete(signavioProcess)
		.where(eq(signavioProcess.modelId, modelId))
		.returning({ modelId: signavioProcess.modelId })
		.all();
	return removed.length > 0;
}
