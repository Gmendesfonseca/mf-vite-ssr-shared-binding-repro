// A per-evaluation identity marker, not a static constant. A static constant
// (e.g. `export const tag = 'shared-lib'`) cannot detect lost sharing: an
// inlined duplicate copy of this module would export the same literal value,
// so any assertion on it would pass whether sharing worked or not. This value
// is generated once, when the module is first evaluated, so two distinct
// evaluations (e.g. one bundled into a host, a separate one bundled into a
// remote) are observably different, and a single shared evaluation produces
// the same id everywhere it is read.
const instanceId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export function getInstanceId() {
  return instanceId;
}
