import { PbfReader } from 'pbf';
import { describe, expect, test } from 'vitest';
import { changeFields, FieldReader, readNumbers, writeField, writeNumbers } from './protobuf';

/** The number, the content, the start and the end of each field. */
function read(message: Uint8Array): (number | Uint8Array)[][] {
	const field = new FieldReader(message);
	const fields = [];
	while (field.next()) {
		const content = field.isBytes ? field.bytes : field.value;
		fields.push([field.number, content, field.start, field.end]);
	}
	return fields;
}

const NUMBERS = [0, 1, 127, 128, 300, 16_383, 16_384, 2 ** 31, 2 ** 40 + 5];

test('numbers are written as other programs read them', () => {
	const reader = new PbfReader(Uint8Array.from(writeNumbers(NUMBERS)));

	expect(NUMBERS.map(() => reader.readVarint())).toEqual(NUMBERS);
});

test('numbers are read as they were written', () => {
	const bytes = Uint8Array.from(writeNumbers(NUMBERS));

	expect(readNumbers(bytes)).toEqual(NUMBERS);
	expect(readNumbers(new Uint8Array())).toEqual([]);
	expect(() => readNumbers(bytes.subarray(0, -1))).toThrow('in the middle of a number');
});

test('only the fields that get a new content change', () => {
	const message = Uint8Array.from([
		...writeField(1, 'water'),
		...writeField(5, 4096),
		...writeField(2, [1, 2]),
		...writeField(2, [3]),
		...writeField(4, 'end')
	]);
	const long = Array.from({ length: 200 }, () => 7);

	const changed = changeFields(message, ({ number, bytes }) =>
		number === 2 && bytes.length === 2 ? Uint8Array.from(long) : undefined
	);

	expect(changed).toEqual(
		Uint8Array.from([
			...writeField(1, 'water'),
			...writeField(5, 4096),
			...writeField(2, long),
			...writeField(2, [3]),
			...writeField(4, 'end')
		])
	);
	expect(changeFields(message, () => undefined)).toBeUndefined();
});

test('fields are read as they were written', () => {
	const long = 'ш'.repeat(200);
	const message = Uint8Array.from([
		...writeField(5, 4096),
		...writeField(1, long),
		...writeField(20, [1, 2, 3]),
		...writeField(4, '')
	]);

	expect(read(message)).toEqual([
		[5, 4096, 0, 3],
		[1, new TextEncoder().encode(long), 3, 406],
		[20, Uint8Array.of(1, 2, 3), 406, 412],
		[4, new Uint8Array(), 412, 414]
	]);
	expect(read(new Uint8Array())).toEqual([]);
});

describe('a message is refused', () => {
	test.each([
		['in the middle of a number', [0x28, 0x80]],
		['in the middle of a text', writeField(1, 'place').slice(0, -1)],
		['after the number of a field', [0x0a]]
	])('if it ends %s', (_where, bytes) => {
		expect(() => read(Uint8Array.from(bytes))).toThrow('ends in the middle');
	});

	test('if a field is of a kind that vector tiles do not have', () => {
		expect(() => read(Uint8Array.of(0x0d, 0, 0, 0, 0))).toThrow('of kind 5');
	});
});
