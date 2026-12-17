/**
 * dsh-artifact-workbench client entry (built to root client.js).
 *
 * Gate 1a-1 keeps the shipped client behavior byte-for-byte equivalent: the
 * frozen legacy workbench module is the only module registered. Gate 1a-4
 * adds the Markdown module (src/client/markdown/) and dispatches by resource
 * type from this entry without rewriting the legacy module.
 */
import { createLegacyModule } from './legacy/workbench.js';

export function createClientModule(require) {
  return createLegacyModule(require);
}

window.__ModuleLoader__.load({
  id: 'dsh-artifact-workbench',
  factory(require) {
    return createClientModule(require);
  },
});
