// Checks odataError (sap-plugin/odata.ts), which reads SAP Gateway's answer from the error an OData
// client throws, for negative API tests. The errors are built the way the SAP Cloud SDK wraps the
// HTTP client's error, which holds the answer in `response`.
import { test, expect } from '../../sap-plugin';
import { odataError } from '../../sap-plugin/odata';

const gatewayBody = {
	error: {
		code: 'V1/045',
		message: { lang: 'en', value: 'Customer is blocked' },
		innererror: {
			errordetails: [
				{ code: 'V1/045', message: 'Customer is blocked', propertyref: '', severity: 'error' },
				{ code: 'V1/555', message: 'Document is incomplete', propertyref: '', severity: 'warning' }
			]
		}
	}
};

/** An error as the SDK throws it, around an HTTP error with this answer. */
const sdkError = (response: unknown) =>
	new Error('Create request failed!', {
		cause: Object.assign(new Error('Request failed with status code 400'), { response })
	});

test('reads status, code, message and every message of the answer', () => {
	expect(odataError(sdkError({ status: 400, data: gatewayBody }))).toEqual({
		status: 400,
		code: 'V1/045',
		message: 'Customer is blocked',
		details: [
			{ code: 'V1/045', message: 'Customer is blocked', severity: 'error' },
			{ code: 'V1/555', message: 'Document is incomplete', severity: 'warning' }
		]
	});
});

test('reads an answer that came as text, and one without errordetails', () => {
	const { innererror: _, ...withoutDetails } = gatewayBody.error;
	const answer = odataError(
		sdkError({ status: 500, data: JSON.stringify({ error: withoutDetails }) })
	);
	expect(answer).toMatchObject({ status: 500, code: 'V1/045', details: [] });
});

test('throws the error it was given when it holds no Gateway answer', () => {
	const cases: unknown[] = [
		new Error('connect ECONNREFUSED'),
		sdkError({ status: 502, data: '<html>Bad Gateway</html>' }),
		sdkError({ status: 400, data: { message: 'not the Gateway form' } }),
		'a string, not an error'
	];
	for (const error of cases) {
		let thrown: unknown;
		try {
			odataError(error);
		} catch (caught) {
			thrown = caught;
		}
		expect(thrown, String(error)).toBe(error);
	}
});
