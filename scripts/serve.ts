// Serves the built site. Without HOST, adapter-node would listen on every network interface.
import { once } from 'node:events';
import type { Server } from 'node:http';

process.env.HOST ||= '127.0.0.1';
process.env.PORT ||= '3000';

// Not a literal in import(): the type check must also work before the first build.
const entry = new URL('../build/index.js', import.meta.url).href;
const { server } = (await import(entry)) as { server: Server };

// Fails if the port is taken, so that `start` never opens somebody else's site.
if (!server.listening) await once(server, 'listening');
