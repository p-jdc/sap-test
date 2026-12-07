/** A failed Signavio request, with a message that can be shown on the page. */
export class SignavioError extends Error {
	constructor(
		message: string,
		readonly status?: number
	) {
		super(message);
		this.name = 'SignavioError';
	}
}
