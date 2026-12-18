/**
 * A name as part of a file name: plain ASCII in lower case, words joined by `-`, at most 60
 * characters. The imports (Octane, SAP Best Practices) and plans written from Signavio name their
 * files with it; the page of an import computes the same name to find what was imported before.
 */
export function slug(name: string): string {
	return (
		name
			.replaceAll('ß', 'ss')
			.normalize('NFKD')
			.replaceAll(/[\u0300-\u036F]/g, '')
			.toLowerCase()
			.replaceAll(/[^a-z0-9]+/g, '-')
			.replaceAll(/^-|-$/g, '')
			.slice(0, 60)
			.replace(/-$/, '') || 'test'
	);
}
