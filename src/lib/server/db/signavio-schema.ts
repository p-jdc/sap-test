import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { ProcessChanges, ProcessOutline, SignavioModel } from '#lib/shared/signavio.js';

/**
 * The processes imported from SAP Signavio (lib/server/signavio-store.ts): per model the diagram
 * as it was at the import. Signavio stays the source; an import of the same model replaces the row.
 */
export const signavioProcess = sqliteTable('signavio_process', {
	/** The model's ID in Signavio. */
	modelId: text('model_id').primaryKey(),
	/** For the order of the list; the same as `model.name`. */
	name: text('name').notNull(),
	/** The model as Signavio described it at the import: name, type, revision, link. */
	model: text('model', { mode: 'json' }).$type<SignavioModel>().notNull(),
	importedAt: integer('imported_at', { mode: 'timestamp_ms' }).notNull(),
	/** The name of the person who imported it, with sign-in on. */
	importedBy: text('imported_by'),
	/** The BPMN 2.0 XML as Signavio exported it. */
	xml: text('xml').notNull(),
	/** The steps read from `xml`. */
	outline: text('outline', { mode: 'json' }).$type<ProcessOutline>().notNull(),
	/** What the last import that changed something changed, against the import before it. */
	changes: text('changes', { mode: 'json' }).$type<ProcessChanges>()
});
