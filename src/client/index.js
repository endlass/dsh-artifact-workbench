/**
 * dsh-artifact-workbench client entry (built to root client.js).
 *
 * Gate 1a-1 kept the frozen legacy workbench module as the only module.
 * Gate 1a-4 adds the Markdown module from src/client/markdown/; both register
 * by resource type through the host document-preview registry:
 *   legacy  → pptx/pdf/html/drawio/mmd/mermaid (priority: extension)
 *   markdown → md/markdown (priority: builtin; official Markdown stays default)
 */
import { createLegacyModule } from './legacy/workbench.js';
import { createMarkdownModule } from './markdown/index.js';
import markdownStyles from './markdown/styles.css';

export function createClientModule(require) {
  const modules = [createLegacyModule(require), createMarkdownModule(require, markdownStyles)];
  const inject = [];
  for (const module of modules) {
    for (const service of module.inject || []) {
      if (!inject.includes(service)) inject.push(service);
    }
  }
  return {
    inject,
    apply(ctx) {
      for (const module of modules) module.apply(ctx);
    },
  };
}

window.__ModuleLoader__.load({
  id: 'dsh-artifact-workbench',
  factory(require) {
    return createClientModule(require);
  },
});
