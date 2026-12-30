import { expect, test } from 'vitest';
import { variables } from './env';

const { schema } = variables.PUBLIC_TILES_URL;

async function read(value: string | undefined) {
	return schema['~standard'].validate(value);
}

test.each([undefined, ''])(
	'without a setting (%j) the tiles come from OpenFreeMap',
	async (value) => {
		expect(await read(value)).toEqual({ value: 'https://tiles.openfreemap.org/planet' });
	}
);

test('another tile address is taken as it is', async () => {
	expect(await read('http://localhost:8080/planet.json')).toEqual({
		value: 'http://localhost:8080/planet.json'
	});
});

test.each(['planet', '/planet', 'ftp://tiles.test/planet', 'javascript:alert(1)'])(
	'%s is refused',
	async (value) => {
		expect(await read(value)).toEqual({
			issues: [{ message: 'PUBLIC_TILES_URL must be an http or https address' }]
		});
	}
);
