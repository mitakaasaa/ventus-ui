// The makers of the map tiles cut the sea into squares, simplify its coasts and join the squares again.
// Where a coast meets a cut, simplifying can move one side of the cut by a step of the tile. Then the two
// sides do not fit any more, and a slit stays open between them, often as long as a square and hardly
// wide enough to be seen. But MapLibre draws a coast along both of its sides: a straight line in the sea.
//
// Here such slits are closed, on the way of a tile from the server to MapLibre. Nothing is painted over
// the line, which would cost time in each frame and let some of the line through. And a painted strip
// would have to be wider the more a tile is enlarged, until it covers land.
import { changeFields, readNumbers, writeNumbers } from './protobuf';
import { FEATURE, isLayer, LAYER, numberIn, POLYGON, TILE, type TileId } from './vector-tile';

/** A tile has 4096 steps from one edge to the other. */
const STEPS = 4096;
/**
 * How far the sides of a slit may be from the cut, in steps. Planetiler, which makes the tiles, simplifies
 * by 0.1 of 256 pixels, which is 1.6 steps, and then rounds.
 */
const REACH = 2;
/**
 * Slits with fewer steps stay, because real land can be as thin as a slit, such as a pier. They are at
 * most 2 pixels long just before the next level, and 4 at level 12: too short for a line.
 */
const SHORTEST = 8;

/**
 * Into how many squares the sea of a level is cut, from west to east and from north to south. From level
 * 6 on the tiles have the sea of OpenStreetMap. Below, it is that of Natural Earth, which is in one piece
 * and ends where the map does: at 180° the sides of one square meet.
 */
const squaresAt = (level: number) => (level < 6 ? 1 : 128);

/** Where cuts run through a column or row of tiles or along its edges, in steps. */
function cutsIn(level: number, tile: number): number[] {
	const square = 2 ** level / squaresAt(level);
	const cuts: number[] = [];
	for (let at = Math.ceil(tile / square) * square; at <= tile + 1; at += square) {
		cuts.push((at - tile) * STEPS);
	}
	return cuts;
}

/** Whether `withoutSlits` could change this tile. */
export function canHaveSlits({ z, x, y }: TileId): boolean {
	return cutsIn(z, x).length > 0 || cutsIn(z, y).length > 0;
}

/** An outer coast with its islands. */
class Polygon {
	/** The polygon that this one has become a part of. */
	private whole?: Polygon;

	get now(): Polygon {
		return this.whole?.now ?? this;
	}

	join(other: Polygon): void {
		if (other.now !== this.now) other.now.whole = this.now;
	}
}

/**
 * A corner of a coast, and the edge from there to the next corner. The sea lies to the right of the edge
 * for those who go along it.
 */
class Corner {
	/** The last corner of a ring is followed by the first. */
	next: Corner = this;

	constructor(
		readonly x: number,
		readonly y: number,
		readonly polygon: Polygon
	) {}
}

/** The commands of a geometry. A number has one of them and, times 8, how often it is done. */
const [MOVE_TO, LINE_TO, CLOSE] = [1, 2, 7];

interface Point {
	readonly x: number;
	readonly y: number;
}

/** Larger than 0 for an outer coast, smaller for that of an island. */
function areaOf(ring: readonly Point[]): number {
	let area = 0;
	let last = ring.at(-1);
	for (const corner of ring) {
		if (last) area += (last.x * corner.y - corner.x * last.y) / 2;
		last = corner;
	}
	return area;
}

/**
 * Reads the corners of all coasts. An island belongs to the outer coast before it. Throws at everything
 * that the format does not allow for polygons: with a guess, a coast could get lost when they are written.
 */
function readCorners(geometry: Uint8Array): Corner[] {
	const numbers = readNumbers(geometry);
	const corners: Corner[] = [];
	let polygon: Polygon | undefined;
	let [at, x, y] = [0, 0, 0];
	/** Reads how often this command is done. */
	const readCommand = (command: number) => {
		const number = numbers[at++] ?? NaN;
		if (number % 8 !== command) throw new Error(`number ${number} instead of command ${command}`);
		return Math.floor(number / 8);
	};
	const readPoint = (): Point => {
		x += readStep(numbers[at++]);
		y += readStep(numbers[at++]);
		return { x, y };
	};

	while (at < numbers.length) {
		if (readCommand(MOVE_TO) !== 1) throw new Error('a coast does not start once');
		const ring = [readPoint()];
		const others = readCommand(LINE_TO);
		if (others < 2) throw new Error('a coast has fewer than 3 corners');
		for (let i = 0; i < others; i++) ring.push(readPoint());
		if (readCommand(CLOSE) !== 1) throw new Error('a coast is not closed once');

		if (areaOf(ring) > 0) polygon = new Polygon();
		if (!polygon) throw new Error('an island comes before all outer coasts');
		let [first, last]: Corner[] = [];
		for (const point of ring) {
			const corner = new Corner(point.x, point.y, polygon);
			first ??= corner;
			if (last) last.next = corner;
			corner.next = first;
			last = corner;
			corners.push(corner);
		}
	}
	return corners;
}

/** Odd numbers stand for negative ones. Throws if the number is missing or larger than the format allows. */
function readStep(code = NaN): number {
	if (!(code < 2 ** 32)) throw new Error(`${code} is no step`);
	return code % 2 ? -(code + 1) / 2 : code / 2;
}
const writeStep = (step: number) => (step < 0 ? -2 * step - 1 : 2 * step);

function writeRings(rings: readonly Point[][]): Uint8Array {
	const numbers: number[] = [];
	let from: Point = { x: 0, y: 0 };
	for (const ring of rings) {
		for (const [i, corner] of ring.entries()) {
			if (i === 0) numbers.push(8 + MOVE_TO);
			if (i === 1) numbers.push(8 * (ring.length - 1) + LINE_TO);
			numbers.push(writeStep(corner.x - from.x), writeStep(corner.y - from.y));
			from = corner;
		}
		numbers.push(8 + CLOSE);
	}
	return Uint8Array.from(writeNumbers(numbers));
}

/** A cut from north to south or from west to east. */
interface Cut {
	readonly at: number;
	readonly along: 'x' | 'y';
	readonly across: 'x' | 'y';
	/** Where the sea is beside an edge whose `along` grows: on the side where `across` is this. */
	readonly sea: 'smaller' | 'larger';
}

/** Where an edge is at some place along the cut. */
function acrossAt(place: number, edge: Corner, { along, across }: Cut): number {
	const part = (place - edge[along]) / (edge.next[along] - edge[along]);
	return edge[across] + part * (edge.next[across] - edge[across]);
}

/** Whether an edge is so long and so straight that it can be the side of a slit. */
const canBeSide = (along: number, across: number) =>
	Math.abs(along) >= SHORTEST && Math.abs(across) * SHORTEST <= Math.abs(along) * 2 * REACH;

interface Slit {
	readonly from: number;
	readonly to: number;
}

/**
 * The slit between two edges that run along the cut side by side, with the sea on their outer sides.
 * `forward` is the one whose `along` grows.
 */
function slitBetween(forward: Corner, back: Corner, cut: Cut): Slit | undefined {
	const { at, along, sea } = cut;
	const from = Math.max(forward[along], back.next[along]);
	const to = Math.min(forward.next[along], back[along]);
	// This also refuses edges in the wrong direction.
	if (to - from < SHORTEST) return undefined;

	const isNear = (edge: Corner) =>
		[from, to].every((place) => Math.abs(acrossAt(place, edge, cut) - at) <= REACH);
	if (!isNear(forward) || !isNear(back)) return undefined;
	const middle = (from + to) / 2;
	const width = acrossAt(middle, back, cut) - acrossAt(middle, forward, cut);
	// If it is less than nothing, there is sea between them. The calculation is not quite exact.
	return (sea === 'smaller' ? width : -width) > -0.01 ? { from, to } : undefined;
}

/**
 * Closes a slit: along it both edges go. What is left of them at its ends is joined there. That is all
 * for each kind of slit: one that ends in the sea, one from coast to coast, whose ring becomes two, and
 * one between two polygons, which become one. Returns the new corners.
 */
function close({ from, to }: Slit, forward: Corner, back: Corner, cut: Cut): Corner[] {
	const newCorner = (place: number, edge: Corner) => {
		const across = acrossAt(place, edge, cut);
		return cut.along === 'x'
			? new Corner(place, across, edge.polygon)
			: new Corner(across, place, edge.polygon);
	};
	const start = { forward: newCorner(from, forward), back: newCorner(from, back) };
	const end = { forward: newCorner(to, forward), back: newCorner(to, back) };
	end.forward.next = forward.next;
	start.back.next = back.next;
	forward.next = start.forward;
	start.forward.next = start.back;
	back.next = end.back;
	end.back.next = end.forward;
	forward.polygon.join(back.polygon);
	return [start.forward, start.back, end.back, end.forward];
}

/** Closes all slits along a cut. `sides` are the edges that can be sides. Returns the new corners. */
function closeAlong(cut: Cut, sides: readonly Corner[]): Corner[] {
	const { at, across } = cut;
	const edges = sides.filter(
		(edge) =>
			Math.min(edge[across], edge.next[across]) <= at + REACH &&
			Math.max(edge[across], edge.next[across]) >= at - REACH
	);
	const added: Corner[] = [];
	// What is left of an edge can be the side of another slit. This ends: with each slit the edges
	// together become shorter by twice its length.
	for (let again = true; again;) {
		again = false;
		for (const forward of edges) {
			for (const back of edges) {
				const slit = slitBetween(forward, back, cut);
				if (!slit) continue;
				const corners = close(slit, forward, back, cut);
				edges.push(...corners);
				added.push(...corners);
				again = true;
			}
		}
	}
	return added;
}

const rounded = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) });

/** The rings that these corners form now: each outer coast before its islands, as tiles must have them. */
function ringsOf(corners: readonly Corner[]): Point[][] {
	const seen = new Set<Corner>();
	const rings = corners.map((first) => {
		const ring: Point[] = [];
		for (let corner = first; !seen.has(corner); corner = corner.next) {
			seen.add(corner);
			const [here, next] = [rounded(corner), rounded(corner.next)];
			if (here.x !== next.x || here.y !== next.y) ring.push(here);
		}
		return { ring, area: areaOf(ring), polygon: first.polygon.now };
	});
	const polygons = Map.groupBy(rings, ({ polygon }) => polygon);
	return [...polygons.values()].flatMap((all) => {
		const outer = all.reduce((largest, one) => (one.area > largest.area ? one : largest));
		const islands = all.filter((one) => one !== outer);
		// Where a slit was, rings of one or two corners remain.
		return [outer, ...islands].map(({ ring }) => ring).filter((ring) => ring.length > 2);
	});
}

/** The same polygons without slits; `undefined` if they have none. */
function closeSlits(geometry: Uint8Array, { z, x, y }: TileId): Uint8Array | undefined {
	const corners = readCorners(geometry);
	const steep = corners.filter((edge) => canBeSide(edge.next.y - edge.y, edge.next.x - edge.x));
	const flat = corners.filter((edge) => canBeSide(edge.next.x - edge.x, edge.next.y - edge.y));
	const added = [
		...cutsIn(z, x).map((at) => closeAlong({ at, along: 'y', across: 'x', sea: 'smaller' }, steep)),
		...cutsIn(z, y).map((at) => closeAlong({ at, along: 'x', across: 'y', sea: 'larger' }, flat))
	].flat();
	return added.length > 0 ? writeRings(ringsOf([...corners, ...added])) : undefined;
}

/** Whether a layer is the sea and has the steps for which the numbers above are. */
const isSea = (layer: Uint8Array) =>
	isLayer('water', layer) && (numberIn(layer, LAYER.extent) ?? 4096) === STEPS;

/**
 * Closes the slits in the sea of a vector tile. A tile that is broken or not as expected stays as it is:
 * MapLibre reports it.
 */
export function withoutSlits(tile: Uint8Array<ArrayBuffer>, id: TileId): Uint8Array<ArrayBuffer> {
	if (!canHaveSlits(id)) return tile;
	const correct = (feature: Uint8Array) =>
		numberIn(feature, FEATURE.type) === POLYGON
			? changeFields(feature, ({ number, bytes }) =>
					number === FEATURE.geometry ? closeSlits(bytes, id) : undefined
				)
			: undefined;
	try {
		const changed = changeFields(tile, (layer) =>
			layer.number === TILE.layer && isSea(layer.bytes)
				? changeFields(layer.bytes, ({ number, bytes }) =>
						number === LAYER.feature ? correct(bytes) : undefined
					)
				: undefined
		);
		return changed ?? tile;
	} catch {
		return tile;
	}
}
