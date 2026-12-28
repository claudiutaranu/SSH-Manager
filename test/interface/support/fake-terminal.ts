type Listener<Value> = (value: Value) => void;

/** What the app uses of a terminal, without drawing anything. */
export class Terminal {
  static readonly opened: Terminal[] = [];

  readonly cols = 80;
  readonly rows = 24;
  readonly buffer = { active: { type: 'normal' } };
  readonly modes = { applicationCursorKeysMode: false };
  readonly textarea = document.createElement('textarea');
  text = '';
  private readonly typing = new Set<Listener<string>>();

  open(container: HTMLElement): void {
    container.append(this.textarea);
    Terminal.opened.push(this);
  }

  write(data: string | Uint8Array, done?: () => void): void {
    this.text += typeof data === 'string' ? data : new TextDecoder().decode(data);
    done?.();
  }

  onData(listener: Listener<string>): { dispose: () => void } {
    this.typing.add(listener);
    return { dispose: () => this.typing.delete(listener) };
  }

  /** As if the user had pressed these keys. */
  input(data: string): void {
    for (const listener of this.typing) listener(data);
  }

  paste(data: string): void {
    this.input(`<paste>${data}</paste>`);
  }

  onResize(): { dispose: () => void } {
    return { dispose: () => undefined };
  }

  focus(): void {
    this.textarea.focus();
  }

  dispose(): void {
    this.typing.clear();
    this.textarea.remove();
  }

  loadAddon(): void {}
}

export class FitAddon {
  fit(): void {}
}
