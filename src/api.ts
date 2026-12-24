import { InputMethodConf, Expander } from "./input_method";
import { ScopeProvider } from "./context_scope";
import { Disposable, TextEditor } from "vscode";

export default interface GenericInputMethodAPI {
  registerInputMethod: (imConf: InputMethodConf) => void;
  registerExpander: (name: string, expander: Expander) => boolean;
  /**
   * Registers a provider of the scope names that input methods can refer to in
   * `context.onlyIn` / `context.notIn` for the given languages.
   */
  registerScopeProvider: (
    languages: readonly string[],
    provider: ScopeProvider
  ) => Disposable;
  unregisterInputMethodByName: (name: string) => Thenable<boolean>;
  invokeInputMethod: (
    editor: TextEditor,
    name?: string | InputMethodConf
  ) => void;
}
