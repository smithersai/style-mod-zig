export type StyleSpec = {readonly [name: string]: string | number | StyleSpec | null}

export interface StyleModule {
  getRules(): string
}

export interface StyleModuleConstructor {
  new(spec: Readonly<Record<string, StyleSpec | null>>, options?: {
    finish?(selector: string): string
  }): StyleModule
  newName(): string
  mount(root: Document | ShadowRoot, modules: StyleModule | readonly StyleModule[], options?: {
    nonce?: string
  }): void
}

export function bindStyleModule(instance: WebAssembly.Instance): StyleModuleConstructor
