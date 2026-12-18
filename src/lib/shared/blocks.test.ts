import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { fieldsOf } from './blocks.js';

/** As sap-tests/sap-plugin/blocks-report.ts writes a block's inputs. */
const inputs = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input' });

describe('the fields of a block', () => {
	test('in their order, with kind, whether given, description and default', () => {
		const schema = inputs(
			z.object({
				customer: z.string().min(1).describe('Sold-to party'),
				quantity: z.number().int().default(2).describe('Quantity'),
				price: z.number().optional(),
				mode: z.enum(['display', 'change']).default('display'),
				years: z.array(z.string()).describe('Fiscal years'),
				flag: z.boolean().nullable()
			})
		);
		expect(fieldsOf(schema)).toEqual([
			{ name: 'customer', kind: 'text', required: true, description: 'Sold-to party' },
			{ name: 'quantity', kind: 'integer', required: false, description: 'Quantity', default: '2' },
			{ name: 'price', kind: 'number', required: false },
			{
				name: 'mode',
				kind: 'choice',
				choices: ['display', 'change'],
				required: false,
				default: 'display'
			},
			{ name: 'years', kind: 'list', item: 'text', required: true, description: 'Fiscal years' },
			{ name: 'flag', kind: 'boolean', required: true }
		]);
	});

	test('none for a schema without properties or one that is not an object', () => {
		expect(fieldsOf(inputs(z.object({})))).toEqual([]);
		expect(fieldsOf(null)).toEqual([]);
		expect(fieldsOf('text')).toEqual([]);
	});
});
