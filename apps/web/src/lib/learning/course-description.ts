export function courseDescription(description: string | null, canEdit: boolean): string {
  if (description?.trim()) return description;
  return canEdit ? 'No description yet. Add one in Course Builder.' : 'No course description available.';
}
