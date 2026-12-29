import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { fontFaces, type FontFile } from './index';

const fontsDir = join(import.meta.dirname, 'fonts');
const networkDir = join(import.meta.dirname, '../../../tests/fixtures/network-2026-12-29');

const russian = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя';
// Two names arrive with U+FFFD, the sign for a letter that was lost before we got it.
const lostLetter = '\uFFFD';

function stationLetters(): string[] {
	const letters = new Set<string>();
	for (const file of readdirSync(networkDir).filter((name) => name.startsWith('stations-'))) {
		const page: { data: { name: string }[] } = JSON.parse(
			gunzipSync(readFileSync(join(networkDir, file))).toString()
		);
		for (const { name } of page.data) for (const letter of name) letters.add(letter);
	}
	return [...letters];
}

// Places of the tags in the table of known tags of the WOFF2 format.
const CMAP = 0;
const GLYF = 10;
const LOCA = 11;
const GSUB = 28;
const OWN_TAG = 63;

/** Unpacks one table of a WOFF2 file. Only for tables that the format does not transform. */
function readTable(file: string, wanted: number): Buffer {
	const font = readFileSync(join(fontsDir, file));
	const tableCount = font.readUInt16BE(12);
	const compressedSize = font.readUInt32BE(20);
	let at = 48;
	const readSize = () => {
		let size = 0;
		let byte: number;
		do {
			byte = font.readUInt8(at++);
			size = size * 128 + (byte & 127);
		} while (byte & 128);
		return size;
	};

	let offset = 0;
	let found: [start: number, end: number] | undefined;
	for (let i = 0; i < tableCount; i++) {
		const flags = font.readUInt8(at++);
		const tag = flags & 63;
		const version = flags >> 6;
		if (tag === OWN_TAG) at += 4;
		let size = readSize();
		// For these two tables version 3 means "not transformed", for all others version 0.
		const transformed = tag === GLYF || tag === LOCA ? version !== 3 : version !== 0;
		if (transformed) size = readSize();
		if (tag === wanted) found = [offset, offset + size];
		offset += size;
	}
	if (!found) throw new Error(`${file} has no table ${wanted}`);
	return brotliDecompressSync(font.subarray(at, at + compressedSize)).subarray(...found);
}

/** The code points that have a glyph, from the subtable of format 4 (all of the basic plane). */
function codePoints(file: string): Set<number> {
	const cmap = readTable(file, CMAP);
	const start = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) =>
		cmap.readUInt32BE(4 + i * 8 + 4)
	).find((offset) => cmap.readUInt16BE(offset) === 4);
	if (start === undefined) throw new Error(`${file} has no character map of format 4`);

	const result = new Set<number>();
	const table = cmap.subarray(start);
	const width = table.readUInt16BE(6);
	for (let at = 0; at < width; at += 2) {
		const last = table.readUInt16BE(14 + at);
		const first = table.readUInt16BE(16 + width + at);
		const delta = table.readUInt16BE(16 + 2 * width + at);
		const rangeAt = 16 + 3 * width + at;
		const range = table.readUInt16BE(rangeAt);
		for (let code = first; code <= last && code !== 0xffff; code++) {
			const glyph =
				range === 0
					? (code + delta) & 0xffff
					: table.readUInt16BE(rangeAt + range + (code - first) * 2);
			if (glyph !== 0) result.add(code);
		}
	}
	return result;
}

/** What a browser can show with a file: the glyphs inside of its declared ranges. */
function shownBy(file: FontFile): number[] {
	const ranges = file['unicode-range'].map((range) => {
		const [first = '', last = first] = range.slice(2).split('-');
		return [parseInt(first, 16), parseInt(last, 16)] as const;
	});
	return [...codePoints(basename(file.url))].filter((code) =>
		ranges.some(([first, last]) => first <= code && code <= last)
	);
}

describe.each(Object.entries(fontFaces))('%s', (_family, files) => {
	const shown = new Set(files.flatMap(shownBy));
	const missing = (letters: Iterable<string>) =>
		[...letters].filter((letter) => !shown.has(letter.codePointAt(0) ?? 0));

	test('contains the letters of Russian', () => {
		expect(missing(russian)).toEqual([]);
	});

	test('contains the letters of all station names', () => {
		const letters = stationLetters();

		expect(letters.length).toBeGreaterThan(100);
		expect(missing(letters)).toEqual([lostLetter]);
	});

	// Only that the feature exists. The widths themselves have to be measured in a browser: there are
	// fonts whose digits differ although they have it.
	test('offers digits of equal width', () => {
		const latin = files.find((file) => file.url.endsWith('-latin.woff2'));
		const features = readTable(basename(latin?.url ?? ''), GSUB);

		expect(features.includes('tnum')).toBe(true);
	});
});

test('the font files take at most 200 kB together and have their licence beside them', () => {
	const names = readdirSync(fontsDir);
	const fonts = names.filter((name) => name.endsWith('.woff2'));
	const size = fonts.reduce((sum, name) => sum + statSync(join(fontsDir, name)).size, 0);

	expect(size).toBeLessThanOrEqual(200_000);
	for (const font of fonts) {
		const licence = `${font.replace(/-(latin|latin-ext|cyrillic)\.woff2$/, '')}-OFL.txt`;
		expect(names).toContain(licence);
	}
});
