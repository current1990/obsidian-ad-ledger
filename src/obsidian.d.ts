declare module "obsidian" {
  export class Events {
    on(name: string, callback: (...data: any[]) => any, ctx?: any): EventRef;
    off(name: string, callback: (...data: any[]) => any): void;
    offref(ref: EventRef): void;
    trigger(name: string, ...data: any[]): void;
  }

  export interface EventRef {}

  export abstract class TAbstractFile {
    vault: Vault;
    path: string;
    name: string;
    parent: TFolder | null;
  }

  export class TFile extends TAbstractFile {
    stat: { ctime: number; mtime: number; size: number };
    basename: string;
    extension: string;
  }

  export class TFolder extends TAbstractFile {
    children: TAbstractFile[];
  }

  export class Vault extends Events {
    getAbstractFileByPath(path: string): TAbstractFile | null;
    read(file: TFile): Promise<string>;
    modify(file: TFile, data: string): Promise<void>;
    create(path: string, data: string): Promise<TFile>;
    createFolder(path: string): Promise<TFolder>;
    on(name: "create" | "modify" | "delete" | "rename", callback: (file: TAbstractFile, oldPath?: string) => any): EventRef;
  }

  export class Workspace extends Events {
    getLeavesOfType(viewType: string): WorkspaceLeaf[];
    getLeaf(newLeaf?: boolean | "tab" | "split" | "window"): WorkspaceLeaf;
    revealLeaf(leaf: WorkspaceLeaf): void;
  }

  export class WorkspaceLeaf {
    view: View;
    setViewState(viewState: { type: string; active?: boolean; state?: any }): Promise<void>;
  }

  export class Component {
    load(): void;
    onload(): void;
    unload(): void;
    onunload(): void;
    addChild<T extends Component>(component: T): T;
    register(cb: () => any): void;
    registerEvent(eventRef: EventRef): void;
  }

  export abstract class View extends Component {
    app: App;
    leaf: WorkspaceLeaf;
    containerEl: HTMLElement;
    constructor(leaf: WorkspaceLeaf);
    abstract getViewType(): string;
    abstract getDisplayText(): string;
    getIcon(): string;
    onOpen(): Promise<void>;
    onClose(): Promise<void>;
  }

  export abstract class ItemView extends View {
    contentEl: HTMLElement;
  }

  export class MarkdownRenderChild extends Component {
    containerEl: HTMLElement;
    constructor(containerEl: HTMLElement);
  }

  export interface MarkdownPostProcessorContext {
    sourcePath: string;
    addChild(child: MarkdownRenderChild): void;
  }

  export class App {
    vault: Vault;
    workspace: Workspace;
  }

  export interface Command {
    id: string;
    name: string;
    callback?: () => any;
  }

  export abstract class Plugin extends Component {
    app: App;
    manifest: any;
    loadData(): Promise<any>;
    saveData(data: any): Promise<void>;
    addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => any): HTMLElement;
    addCommand(command: Command): Command;
    addSettingTab(settingTab: PluginSettingTab): void;
    registerView(type: string, viewCreator: (leaf: WorkspaceLeaf) => View): void;
    registerMarkdownCodeBlockProcessor(
      language: string,
      handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<any> | void,
      sortOrder?: number
    ): void;
  }

  export class Modal {
    app: App;
    containerEl: HTMLElement;
    modalEl: HTMLElement;
    titleEl: HTMLElement;
    contentEl: HTMLElement;
    constructor(app: App);
    open(): void;
    close(): void;
    onOpen(): void;
    onClose(): void;
  }

  export abstract class PluginSettingTab {
    app: App;
    plugin: Plugin;
    containerEl: HTMLElement;
    constructor(app: App, plugin: Plugin);
    abstract display(): void;
    hide(): void;
  }

  export class Setting {
    settingEl: HTMLElement;
    infoEl: HTMLElement;
    nameEl: HTMLElement;
    descEl: HTMLElement;
    controlEl: HTMLElement;
    constructor(containerEl: HTMLElement);
    setName(name: string): this;
    setDesc(desc: string): this;
    setHeading(): this;
    addText(cb: (text: TextComponent) => any): this;
    addDropdown(cb: (dropdown: DropdownComponent) => any): this;
    addButton(cb: (button: ButtonComponent) => any): this;
  }

  export class TextComponent {
    inputEl: HTMLInputElement;
    setPlaceholder(placeholder: string): this;
    setValue(value: string): this;
    onChange(callback: (value: string) => any): this;
  }

  export class DropdownComponent {
    selectEl: HTMLSelectElement;
    addOption(value: string, display: string): this;
    setValue(value: string): this;
    onChange(callback: (value: string) => any): this;
  }

  export class ButtonComponent {
    buttonEl: HTMLButtonElement;
    setButtonText(name: string): this;
    setCta(): this;
    setWarning(): this;
    onClick(callback: (evt: MouseEvent) => any): this;
  }

  export class Notice {
    constructor(message: string, timeout?: number);
  }

  export function normalizePath(path: string): string;
}

interface DomElementInfo {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null>;
  title?: string;
  href?: string;
  type?: string;
  value?: string;
  placeholder?: string;
}

interface HTMLElement {
  empty(): void;
  addClass(...classes: string[]): void;
  removeClass(...classes: string[]): void;
  createDiv(o?: DomElementInfo | string): HTMLDivElement;
  createSpan(o?: DomElementInfo | string): HTMLSpanElement;
  createEl<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    o?: DomElementInfo | string
  ): HTMLElementTagNameMap[K];
}

interface Element {
  addClass(...classes: string[]): void;
  removeClass(...classes: string[]): void;
}
