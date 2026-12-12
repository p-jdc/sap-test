import type { Issue } from '../types.js';
import type { Lang } from './lang.js';
import { texts } from './catalogue.js';

/**
 * A test-file finding in the reader's language. The server words findings in English (they also
 * go into logs and the generator's checks); the rule id says which text it is. A rule the
 * catalogue does not know keeps the server's English text.
 */
export function issueText(issue: Pick<Issue, 'rule' | 'message' | 'selector'>, lang: Lang): string {
	const say = texts(lang).finding;
	if (issue.rule === 'no-css-xpath') return say['no-css-xpath'](issue.selector ?? 'css');
	const text = Object.entries(say).find(([rule]) => rule === issue.rule)?.[1];
	return typeof text === 'string' ? text : issue.message;
}
