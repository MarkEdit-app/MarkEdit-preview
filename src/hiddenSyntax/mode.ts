import { Compartment } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

const extensionCompartment = new Compartment();
export const hiddenSyntaxModeExtension = extensionCompartment.of([]);

let modeChangeVersion = 0;
export async function setHiddenSyntaxMode(view: EditorView, enabled: boolean) {
  const change = ++modeChangeVersion;
  const syntax = enabled ? await import('./index') : undefined;

  if (change !== modeChangeVersion) {
    return;
  }

  view.dispatch({
    effects: extensionCompartment.reconfigure(syntax?.extensionForView(view) ?? []),
  });

  if (enabled) {
    view.requestMeasure();
  }
}
