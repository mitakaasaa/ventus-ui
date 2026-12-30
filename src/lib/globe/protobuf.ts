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
