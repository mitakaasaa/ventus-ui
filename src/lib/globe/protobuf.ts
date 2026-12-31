// As much of the protobuf format as vector tiles need. A message is a row of fields, each with a
// number that says what it is; the content is a number or some bytes, such as a text or a message.

/** Fields whose content is a number and those whose content is bytes. Vector tiles have no others. */
const [NUMBER, BYTES] = [0, 2];

/**
 * Goes through the fields of a message, in order. `next` throws if a field is not of a known kind or not
 * complete. One object for all fields, because a map tile has tens of thousands of them.
 */
export class FieldReader {
	/** Which field it is. */
	number = 0;
	/** Where the field starts and where it ends. */
	start = 0;
	end = 0;
	/** The content of a number; for bytes how many there are. */
	value = 0;
	isBytes = false;

	constructor(private readonly message: Uint8Array) {}

	/** The content of a field that consists of bytes. */
	get bytes(): Uint8Array {
		return this.message.subarray(this.end - this.value, this.end);
	}

	/** Goes to the next field, the first one at the beginning; `false` if there is none. */
	next(): boolean {
		this.start = this.end;
		if (this.end >= this.message.length) return false;
		const tag = this.readNumber();
		const kind = tag % 8;
		this.number = Math.floor(tag / 8);
		if (kind !== NUMBER && kind !== BYTES) {
			throw new Error(`field ${this.number} is of kind ${kind}`);
		}
		this.value = this.readNumber();
		this.isBytes = kind === BYTES;
		if (this.isBytes) this.end += this.value;
		if (this.end > this.message.length) {
			throw new Error(`the message ends in the middle of field ${this.number}`);
		}
		return true;
	}

	private readNumber(): number {
		let value = 0;
		for (let factor = 1; ; factor *= 128) {
			const byte = this.message[this.end++];
			if (byte === undefined) throw new Error('the message ends in the middle of a number');
			value += (byte % 128) * factor;
			if (byte < 128) return value;
		}
	}
}

/** Numbers as a row of bytes, seven bits in each, as in fields that consist of numbers. */
export function writeNumbers(values: readonly number[]): number[] {
	return values.flatMap((value) => {
		const bytes: number[] = [];
		let rest = value;
		for (; rest >= 128; rest = Math.floor(rest / 128)) bytes.push((rest % 128) + 128);
		return [...bytes, rest];
	});
}

/** A field with a number, a text or the bytes of a message. */
export function writeField(number: number, content: number | string | readonly number[]): number[] {
	if (typeof content === 'number') return writeNumbers([number * 8 + NUMBER, content]);
	const bytes = typeof content === 'string' ? [...new TextEncoder().encode(content)] : content;
	return [...writeNumbers([number * 8 + BYTES, bytes.length]), ...bytes];
}

/** The numbers in a row of bytes that `writeNumbers` has written. */
export function readNumbers(bytes: Uint8Array): number[] {
	const values: number[] = [];
	let value = 0;
	let factor = 1;
	for (const byte of bytes) {
		value += (byte % 128) * factor;
		if (byte < 128) {
			values.push(value);
			value = 0;
			factor = 1;
		} else factor *= 128;
	}
	if (factor > 1) throw new Error('the bytes end in the middle of a number');
	return values;
}

export function joinBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	const whole = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
	let at = 0;
	for (const part of parts) {
		whole.set(part, at);
		at += part.length;
	}
	return whole;
}

/**
 * A copy of a message with new content for those of its fields for which `change` gives some;
 * `undefined` if it gives none.
 */
export function changeFields(
	message: Uint8Array,
	change: (field: FieldReader) => Uint8Array | undefined
): Uint8Array<ArrayBuffer> | undefined {
	const parts: Uint8Array[] = [];
	let copied = 0;
	const field = new FieldReader(message);
	while (field.next()) {
		const content = field.isBytes ? change(field) : undefined;
		if (!content) continue;
		const head = writeNumbers([field.number * 8 + BYTES, content.length]);
		parts.push(message.subarray(copied, field.start), Uint8Array.from(head), content);
		copied = field.end;
	}
	return parts.length > 0 ? joinBytes([...parts, message.subarray(copied)]) : undefined;
}
