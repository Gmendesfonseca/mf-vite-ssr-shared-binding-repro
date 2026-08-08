import { getInstanceId } from 'shared-lib';

// Called by the host after loading this module through the container
// protocol. Reports which `shared-lib` module instance this exposed module
// actually ended up bound to.
export function renderWidget() {
  return { sharedInstanceId: getInstanceId() };
}
