// Keep the model name, Host ID and required permission paired across selection and dispatch.
export const nativeTools = {
  read_file: { id: 'workspace.read_file', permission: 'workspace.read' },
  propose_file: { id: 'workspace.propose_file', permission: 'workspace.propose' },
  ask_user: { id: 'interaction.ask_user', permission: 'interaction.ask' },
} as const

type NativeName = keyof typeof nativeTools

export function taskToolNames(planned: boolean): NativeName[] {
  return planned ? ['read_file', 'propose_file', 'ask_user'] : ['read_file', 'propose_file']
}

// Undefined means no checker. An empty input list means submission is now required.
export function selectRunTools(planned: boolean, pending: readonly string[] | undefined, permissions: ReadonlySet<string>) {
  const next = pending === undefined ? undefined : pending.length ? 'read_file' : 'propose_file'
  const candidates: NativeName[] = next ? [next] : taskToolNames(planned)
  const names = candidates.filter(name => permissions.has(nativeTools[name].permission))
  return { next, names, restricted: names.length !== candidates.length }
}
