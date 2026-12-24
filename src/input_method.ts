import {
  CompletionItem,
  CompletionItemKind,
  ExtensionContext,
  SnippetString,
  CompletionItemProvider,
  TextDocument,
  Position,
  CancellationToken,
  CompletionContext,
  Range,
  QuickPickItem,
  TextEditor,
  window,
  workspace,
  ConfigurationChangeEvent
} from "vscode";
import { readFileSync } from "fs";
import { InputMethodException } from "./exception";
import { AbbreviationTrie } from "./abbreviation_tracker";
import {
  ContextGuardConfig,
  ScopeRegistry,
  shouldAutoTrigger
} from "./context_scope";
import { markdownScopes } from "./markdown_scope";
import * as path from "path";

export const Expanders: Map<string, Expander> = new Map();

export const Scopes = new ScopeRegistry();
Scopes.register(["markdown"], markdownScopes);

export default class InputMethod implements CompletionItemProvider {
  public name: string = "Dummy";
  public languages: string[] = [];
  public triggers: string[] = [];
  public enabled: boolean = true;
  public autoTrigger: boolean = true;
  public contextGuard?: ContextGuardConfig;
  public renderMode: Expander = SimpleExpander;
  public commandName?: string;

  private oldConf: InputMethodConf = {
    name: "",
    languages: [],
    triggers: [],
    dictionary: []
  };
  public dictionary: InputMethodItem[] = [];
  public trie: AbbreviationTrie<InputMethodItem> = new AbbreviationTrie();
  private showQuickPick?: (
    im: InputMethod,
    editor: TextEditor,
    forced?: boolean
  ) => any;

  constructor(context: ExtensionContext, confSeed: InputMethodConf) {
    if (confSeed.configurationName) {
      const confKey = confSeed.configurationName;
      const confer: InputMethodConf | undefined = workspace
        .getConfiguration()
        .get(confKey);
      if (!confer) {
        throw new InputMethodException(
          "Configuration scope error",
          `Configuration scope "${confKey}" not found`
        );
      } else {
        const builder = confSeed.onDidChangeConfiguration;
        let updateIt = (v: any) => {
          this.updateConf(context, v);
        };
        if (builder) {
          updateIt = v => {
            const newConf = Object.assign({}, this.oldConf);
            const is = builder(v);
            newConf.dictionary = is;
            this.updateConf(context, newConf);
          };
        }

        const onChange = (evt: ConfigurationChangeEvent) => {
          if (evt.affectsConfiguration(confKey)) {
            const val = workspace.getConfiguration().get(confKey);
            if (val) {
              updateIt(val);
            } else {
              window
                .showErrorMessage(
                  `Configuration ${confKey} updated, but ill-formed`,
                  "Revert"
                )
                .then(msg => {
                  if (msg === "Revert") {
                    workspace
                      .getConfiguration()
                      .update(confKey, this.oldConf);
                  }
                });
            }
          }
        };

        const updater = workspace.onDidChangeConfiguration(
          onChange,
          this,
          context.subscriptions
        );

        context.subscriptions.push(updater);
      }
    }

    this.updateConf(context, confSeed);
  }

  public updateConf<T extends InputMethodConf>(
    context: ExtensionContext,
    conf: T
  ) {
    this.oldConf = conf;
    this.name = conf.name;
    this.languages = conf.languages ?? [];
    this.triggers = conf.triggers ?? [];
    this.enabled = conf.enabled ?? true;
    this.autoTrigger = conf.autoTrigger ?? true;
    this.contextGuard = conf.context;
    this.dictionary = [];
    this.showQuickPick = conf.showQuickPick;

    const renderModeSeed = conf.renderMode
      ? conf.renderMode
      : RenderMode.Snippet;
    if (typeof renderModeSeed === "string") {
      if (renderModeSeed === RenderMode.Snippet) {
        this.renderMode = SimpleExpander;
      } else if (renderModeSeed === RenderMode.String) {
        this.renderMode = RawStringExpander;
      } else {
        const exp = Expanders.get(renderModeSeed);
        if (exp) {
          this.renderMode = exp;
        } else {
          throw new InputMethodException(
            "Initialisation Error",
            `No expander \`${renderModeSeed}' found`
          );
        }
      }
    } else {
      this.renderMode = renderModeSeed;
    }

    this.commandName = conf.commandName;

    function parseFile(fp: string) {
      if (!path.isAbsolute(fp)) {
        fp = context.asAbsolutePath(fp);
      }

      return JSON.parse(readFileSync(fp, "utf8"));
    }

    const dictSeed = conf.dictionary;
    let dict: InputMethodItemConfig[] = [];
    if (typeof dictSeed === "string") {
      dict = parseFile(dictSeed);
    } else {
      dictSeed.forEach(i => {
        if (typeof i === "string") {
          dict = dict.concat(parseFile(i));
        } else {
          dict.push(i);
        }
      });
    }

    this.dictionary = dict.map(this.renderMode);
    this.rebuildTrie();
  }

  public rebuildTrie(): void {
    this.trie = new AbbreviationTrie(
      this.dictionary.map(item => ({ label: item.label, item }))
    );
  }

  public matchesLanguage(languageId: string): boolean {
    return this.languages.includes(languageId);
  }

  public canAutoTrigger(
    document: TextDocument,
    triggerOffset: number
  ): boolean {
    if (!this.enabled || !this.autoTrigger) {
      return false;
    }
    if (!this.matchesLanguage(document.languageId)) {
      return false;
    }
    return shouldAutoTrigger(
      document.getText(),
      triggerOffset,
      document.languageId,
      Scopes,
      this.contextGuard
    );
  }

  /**
   * Finds an active trigger before `position` on the current line whose
   * suffix forms a valid prefix in this input method's trie.
   */
  private findTriggerOnLine(
    document: TextDocument,
    position: Position
  ): { trigger: string; triggerOffset: number; prefix: string } | undefined {
    const linePrefix = document.lineAt(position.line).text.slice(
      0,
      position.character
    );
    const lineStartOffset = document.offsetAt(new Position(position.line, 0));

    // Search backwards for the nearest trigger character
    for (let i = linePrefix.length - 1; i >= 0; i--) {
      for (const trigger of this.triggers) {
        if (trigger.length === 0) {
          continue;
        }
        if (linePrefix.startsWith(trigger, i)) {
          const prefix = linePrefix.slice(i + trigger.length);
          if (this.trie.hasPrefix(prefix)) {
            return {
              trigger,
              triggerOffset: lineStartOffset + i,
              prefix
            };
          }
          // Nearest trigger didn't match a valid prefix; stop searching further left
          return undefined;
        }
      }
    }
    return undefined;
  }

  public async provideCompletionItems(
    document: TextDocument,
    position: Position,
    _token: CancellationToken,
    _context: CompletionContext
  ): Promise<CompletionItem[] | undefined> {
    const globalEnabled = workspace
      .getConfiguration("generic-input-methods")
      .get<boolean>("enabled", true);
    if (!globalEnabled || !this.enabled || !this.autoTrigger) {
      return undefined;
    }

    const match = this.findTriggerOnLine(document, position);
    if (!match) {
      return undefined;
    }

    if (
      !shouldAutoTrigger(
        document.getText(),
        match.triggerOffset,
        document.languageId,
        Scopes,
        this.contextGuard
      )
    ) {
      return undefined;
    }

    const replaceRange = new Range(
      document.positionAt(match.triggerOffset),
      position
    );

    const candidates = this.trie.getCompletions(match.prefix);
    return candidates.map(({ label, item }) => {
      const snippet = item.toSnippet();
      const ci = new CompletionItem(
        {
          label: `${match.trigger}${label}`,
          description: item.description || snippet.value
        },
        CompletionItemKind.Text
      );
      ci.insertText = snippet;
      ci.filterText = `${match.trigger}${label}`;
      ci.range = replaceRange;
      ci.documentation = item.description
        ? `${item.description} (${snippet.value})`
        : snippet.value;
      return ci;
    });
  }

  public async quickPickItems(): Promise<RenderableQuickPickItem[]> {
    return this.dictionary.map(i => ({
      description: i.description,
      label: i.label,
      toSnippet: (e?: string) => i.toSnippet(e)
    }));
  }

  public async invokeQuickPick(editor: TextEditor, forced: boolean = false) {
    if (this.showQuickPick) {
      this.showQuickPick(this, editor, forced);
    } else {
      if (forced || this.languages.includes(editor.document.languageId)) {
        const picks: RenderableQuickPickItem[] = await this.quickPickItems();
        let selection: string | undefined;
        if (!editor.selection.isEmpty) {
          selection = editor.document.getText(editor.selection);
        }
        const item = await window.showQuickPick(picks);
        if (!item) {
          return;
        }
        await editor.insertSnippet(item.toSnippet(selection));
      }
    }
  }
}

export class SimpleInputMethodItem implements ToSnippet {
  public label: string;
  public body: string;
  public description?: string;
  constructor(i: InputMethodItemConfig) {
    this.label = i.label;
    this.body = i.body;
    this.description = i.description;
  }

  public toSnippet(_?: string): SnippetString {
    return new SnippetString(this.body);
  }
}

export interface InputMethodItem extends ToSnippet {
  label: string;
  body: string;
  description?: string;
}

export interface ToSnippet {
  toSnippet(selection?: string): SnippetString;
}

export enum RenderMode {
  Snippet = "snippet",
  String = "string"
}

export interface RenderableQuickPickItem extends QuickPickItem, ToSnippet {}

export interface InputMethodConf {
  name: string;
  languages: string[];
  triggers: string[];
  dictionary: (InputMethodItemConfig | string)[] | string;
  enabled?: boolean;
  autoTrigger?: boolean;
  context?: ContextGuardConfig;
  renderMode?: RenderMode | string | Expander;
  commandName?: string;
  showQuickPick?: (
    im: InputMethod,
    editor: TextEditor,
    forced?: boolean
  ) => any;

  configurationName?: string;
  onDidChangeConfiguration?: (config: any) => InputMethodItemConfig[];
}

export interface InputMethodItemConfig {
  label: string;
  body: string;
  description?: string;
  [index: string]: any;
}

export type Expander = (conf: InputMethodItemConfig) => InputMethodItem;

export const SimpleExpander: Expander = i => new SimpleInputMethodItem(i);

export const RawStringExpander: Expander = i => {
  const escaped = i.body.replace(/([\\$}])/g, "\\$1");
  return new SimpleInputMethodItem({ ...i, body: escaped });
};
