export function useWorkspaceNavigation() {
  return { navigate: () => undefined, back: () => undefined };
}
export function useUnsavedChanges() {
  return { confirmDiscard: () => true, markSaved: () => undefined };
}
