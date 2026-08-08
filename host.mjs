// A minimal server-side host, using only the public @module-federation/runtime
// API (no Vite, no host-side codegen) -- the same "pure runtime" consumption
// pattern module-federation/vite's own examples/vite-runtime-register uses.
//
// This intentionally sidesteps having the host be its own Vite/federation
// build. See README.md ("Why the host is a plain script") for why that keeps
// this reproduction attributable to the remote's SSR shared-binding
// resolution specifically, rather than to host build configuration.

import { createInstance } from '@module-federation/runtime';
import ssrEntryLoaderPlugin from '@module-federation/vite/ssrEntryLoader';
import { execFile } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as hostSharedLib from 'shared-lib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const remoteDist = resolve(__dirname, 'packages/remote/dist');

const CONTENT_TYPES = { '.js': 'text/javascript', '.json': 'application/json' };

// Real deployments serve a remote's build output over HTTP, not from the
// local filesystem -- @module-federation/runtime's Node.js loader only
// accepts http(s) (or bare Node builtin) specifiers for a remote entry, so a
// bare `file://` path is rejected outright. This is a plain static file
// server, no framework, serving exactly what `npm run build` produced.
function startStaticServer(rootDir) {
  return new Promise((onListening) => {
    const server = createServer((req, res) => {
      const filePath = join(rootDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream',
      });
      createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => onListening(server));
  });
}

// Runs `code` as a standalone ES module in a fresh Node process from this
// project's directory (so it can resolve the same node_modules) and returns
// its stdout. Used for the known-positive control below, which needs a
// pristine module cache -- the module-federation runtime keeps global state
// once a remote has been loaded once in a process.
function runNodeScript(code) {
  return new Promise((onDone, onError) => {
    execFile(
      process.execPath,
      ['--input-type=module', '-e', code],
      { encoding: 'utf8', timeout: 15_000, cwd: __dirname },
      (error, stdout, stderr) => {
        if (error) onError(new Error(`${error.message}\n${stderr}`));
        else onDone(stdout);
      }
    );
  });
}

const server = await startStaticServer(remoteDist);
const { port } = server.address();
const remoteEntryUrl = `http://127.0.0.1:${port}/remoteEntry.ssr.js`;

// --- Known-positive control (validate the instrument first) --------------
// The generated shared-lib proxy inside the remote's SSR bundle reads from
// `globalThis.__mf_module_cache__.share['default:shared-lib']` before
// deciding whether to fall back to its own local copy (see README.md for how
// this was found by inspecting the built output directly). Manually seed
// that exact cache entry with a known sentinel, in a fresh subprocess, and
// confirm the remote's Widget reports the sentinel back. If this control
// fails, the cache-shape understanding below is wrong and the real result
// would prove nothing -- a mismatch could just mean this script is looking
// in the wrong place, not that sharing was actually lost.
const CONTROL_SENTINEL = 'control-sentinel-value';
// Async, not *Sync*: the subprocess below fetches the SSR entry from the
// static server started above, which runs in *this* process. A synchronous
// spawn would block this process's event loop and the server could never
// answer that request -- the two would deadlock against each other.
const controlOutput = (
  await runNodeScript(`
    import { createInstance } from '@module-federation/runtime';
    import ssrEntryLoaderPlugin from '@module-federation/vite/ssrEntryLoader';
    globalThis.__mf_module_cache__ = {
      share: { 'default:shared-lib': { getInstanceId: () => '${CONTROL_SENTINEL}' } },
      remote: {},
    };
    const mf = createInstance({ name: 'controlHost', remotes: [], plugins: [ssrEntryLoaderPlugin()] });
    mf.registerRemotes([{ name: 'remote', entry: '${remoteEntryUrl}', type: 'module' }]);
    const { renderWidget } = await mf.loadRemote('remote/Widget');
    console.log(renderWidget().sharedInstanceId);
  `)
).trim();

if (controlOutput !== CONTROL_SENTINEL) {
  console.error(
    `INSTRUMENT BROKEN: expected the remote to report the seeded sentinel ` +
      `"${CONTROL_SENTINEL}", got "${controlOutput}". Aborting -- the result ` +
      `below would not be trustworthy.`
  );
  server.close();
  process.exit(1);
}
console.log(
  `[control] remote reported the manually-seeded cache value ("${controlOutput}") -> OK\n`
);

// This is "the" singleton instance as far as the host is concerned -- the
// same module object registered below as the shared provider.
const hostInstanceId = hostSharedLib.getInstanceId();

// `@module-federation/runtime`'s own built-in Node loader uses
// `vm.SourceTextModule` (needs `--experimental-vm-modules`) unless something
// overrides the `loadEntry` lifecycle hook. `@module-federation/vite` ships
// exactly that override -- the same `ssrEntryLoaderPlugin` a Vite-generated
// host bundle wires in automatically -- defaulting to its 'temp-file'
// strategy (fetch the SSR entry, write it to a local temp file, dynamic
// `import()` it). Registering it here reproduces a real Node SSR host's
// default remote-loading path, not a hand-rolled substitute for it.
const mf = createInstance({
  name: 'host',
  remotes: [],
  plugins: [ssrEntryLoaderPlugin()],
});

// Standard public API for a host that already holds a loaded copy of a
// shared dependency and wants to offer it into the federation share scope
// (see module-federation/vite's own examples/vite-runtime-register/vite-host/src/runtime.js
// for the same pattern applied to react/react-dom).
mf.registerShared({
  'shared-lib': {
    version: '1.0.0',
    scope: 'default',
    get: async () => () => hostSharedLib,
    shareConfig: {
      singleton: true,
      requiredVersion: '^1.0.0',
    },
  },
});

mf.registerRemotes([{ name: 'remote', entry: remoteEntryUrl, type: 'module' }]);

try {
  const widgetModule = await mf.loadRemote('remote/Widget');
  const { renderWidget } = widgetModule;
  const { sharedInstanceId: remoteObservedId } = renderWidget();

  console.log(`host's own shared-lib instance id:      ${hostInstanceId}`);
  console.log(`instance id the remote's Widget saw:    ${remoteObservedId}`);

  if (hostInstanceId === remoteObservedId) {
    console.log('\nMATCH -- the remote resolved the host-registered shared-lib instance.');
    console.log('Sharing worked correctly at this version; nothing to report.');
  } else {
    console.log('\nMISMATCH -- the remote used a different shared-lib instance than the one');
    console.log('the host registered as the singleton. Sharing was lost silently: no error,');
    console.log('no hang, renderWidget() returned a normal-looking value either way.');
    process.exitCode = 1;
  }
} finally {
  server.close();
  // Force exit -- an open keep-alive socket from fetching the remote over
  // HTTP would otherwise hold the event loop open indefinitely.
  process.exit(process.exitCode ?? 0);
}
