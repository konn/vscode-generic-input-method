"use strict";
import {
  commands,
  ExtensionContext,
  languages,
  window,
  workspace,
  WorkspaceConfiguration,
  Disposable,
  TextEditor
} from "vscode";
import InputMethod, {
  InputMethodConf,
  Expander,
  Expanders,
  Scopes
} from "./input_method";
import { AbbreviationRewriter } from "./abbreviation_rewriter";
import GenericInputMethodAPI from "./api";

const registered: Map<string, [InputMethod, Disposable[]]> = new Map();

function isInputMethodConf(
  im: InputMethodConf | InputMethod
): im is InputMethodConf {
  const casted = <InputMethod>im;
  return (
    casted.provideCompletionItems === undefined ||
    casted.invokeQuickPick === undefined
  );
}

const INPUT_METHOD_DEFINITIONS_KEY = "generic-input-methods.input-methods";
const defaultInputMethodNames: Set<string> = new Set();

export function activate(context: ExtensionContext): GenericInputMethodAPI {
  const conf: WorkspaceConfiguration = workspace.getConfiguration();
  const inputMethods: InputMethodConf[] = conf.get(
    INPUT_METHOD_DEFINITIONS_KEY,
    []
  );

  const rewriter = new AbbreviationRewriter(() =>
    Array.from(registered.values(), ([im]) => im)
  );
  context.subscriptions.push(rewriter);

  const bindInputMethodProviders = (im: InputMethod): Disposable[] => {
    const desps: Disposable[] = [];
    im.languages.forEach(lang => {
      const compProvider = languages.registerCompletionItemProvider(
        lang,
        im,
        ...im.triggers
      );
      desps.push(compProvider);
      context.subscriptions.push(compProvider);
    });
    const cmdName = im.commandName;
    if (cmdName) {
      const pickCommand = commands.registerTextEditorCommand(
        `extension.complete.${cmdName}`,
        editor => im.invokeQuickPick(editor)
      );
      desps.push(pickCommand);
      context.subscriptions.push(pickCommand);
    }
    return desps;
  };

  const registerInputMethod = (imConf: InputMethodConf) => {
    const existing = registered.get(imConf.name);
    if (existing) {
      existing[1].forEach(d => d.dispose());
      registered.delete(imConf.name);
    }

    const im: InputMethod = isInputMethodConf(imConf)
      ? new InputMethod(context, imConf)
      : imConf;
    defaultInputMethodNames.add(im.name);
    const desps = bindInputMethodProviders(im);
    registered.set(im.name, [im, desps]);
  };

  inputMethods.forEach(registerInputMethod);

  workspace.onDidChangeConfiguration(
    evt => {
      if (evt.affectsConfiguration(INPUT_METHOD_DEFINITIONS_KEY)) {
        const updatedInputMethods: InputMethodConf[] = workspace
          .getConfiguration()
          .get(INPUT_METHOD_DEFINITIONS_KEY, []);
        defaultInputMethodNames.forEach(v => {
          if (updatedInputMethods.every(i => i.name !== v)) {
            defaultInputMethodNames.delete(v);
            const target = registered.get(v);
            if (target) {
              target[1].forEach(d => d.dispose());
              registered.delete(v);
            }
          }
        });
        updatedInputMethods.forEach(imConf => {
          const entry = registered.get(imConf.name);
          if (entry) {
            entry[0].updateConf(context, imConf);
            entry[1].forEach(d => d.dispose());
            entry[1] = bindInputMethodProviders(entry[0]);
          } else {
            registerInputMethod(imConf);
          }
        });
      }
    },
    null,
    context.subscriptions
  );

  const registerExpander = (name: string, expand: Expander): boolean => {
    if (Expanders.has(name)) {
      return false;
    } else {
      Expanders.set(name, expand);
      return true;
    }
  };

  const invokeInputMethod = async (
    editor: TextEditor,
    name?: string | InputMethodConf
  ) => {
    let im: InputMethod | undefined;
    if (!name) {
      const items: { label: string; im: InputMethod }[] = [];
      registered.forEach(([i], label) => {
        items.push({ label, im: i });
      });
      const item = await window.showQuickPick(items);
      if (item && item.im) {
        im = item.im;
      }
    } else if (typeof name === "string") {
      const targ = registered.get(name);
      if (targ) {
        im = targ[0];
      }
    } else if (name) {
      im = new InputMethod(context, name);
    }

    if (im) {
      im.invokeQuickPick(editor, true);
    }
  };

  context.subscriptions.push(
    commands.registerTextEditorCommand(
      "extension.input-methods.invoke",
      (editor, _edit, ...args) => invokeInputMethod(editor, ...args)
    ),
    commands.registerCommand("extension.input-methods.toggle", async () => {
      const cfg = workspace.getConfiguration("generic-input-methods");
      const current = cfg.get<boolean>("enabled", true);
      await cfg.update("enabled", !current, true);
      window.showInformationMessage(
        `Generic Input Method auto-trigger ${!current ? "enabled" : "disabled"}.`
      );
    }),
    commands.registerTextEditorCommand(
      "extension.input-methods.commit",
      async editor => {
        await rewriter.commitAll(editor);
      }
    ),
    commands.registerCommand("extension.input-methods.abort", () => {
      rewriter.abortAll();
    })
  );

  const api: GenericInputMethodAPI = {
    unregisterInputMethodByName: (name: string): Thenable<boolean> =>
      Promise.resolve().then(() => {
        const targ = registered.get(name);
        if (targ) {
          registered.delete(name);
          targ[1].forEach(d => d.dispose());
          return true;
        } else {
          return false;
        }
      }),
    registerInputMethod,
    invokeInputMethod,
    registerExpander,
    registerScopeProvider: (languageIds, provider) =>
      Disposable.from(Scopes.register(languageIds, provider))
  };

  return api;
}

export function deactivate() {
  registered.forEach(([, desps]) => desps.forEach(d => d.dispose()));
  registered.clear();
  defaultInputMethodNames.clear();
}
