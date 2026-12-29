// Serves the built site in a process of its own and tells the test which port it got.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

// The channel closes when the test process ends, however it ends: never outlive it.
process.on('disconnect', () => process.exit());

const directory = pathToFileURL(`${process.argv[2]}/`);
await import(new URL('scripts/serve.ts', directory).href);
// The module that serve.ts has just started, not a second server.
const { server } = (await import(new URL('build/index.js', directory).href)) as { server: Server };
process.send?.((server.address() as AddressInfo).port);
