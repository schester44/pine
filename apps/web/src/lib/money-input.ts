/**
 * Spreadsheet-style keydown for amount inputs: when the whole value is selected (as it is right
 * after focusing), typing an operator (+ - * /) appends it to the existing value instead of
 * replacing it, so "+20" means "current + 20". Digits still replace the selection.
 *
 * Use as `onKeyDown={(e) => { keepValueOnOperator(e, setValue); ... }}`.
 */
export function keepValueOnOperator(
  e: React.KeyboardEvent<HTMLInputElement>,
  setValue: (v: string) => void,
) {
  if (!["+", "-", "*", "/"].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
  const el = e.currentTarget;
  const value = el.value.trim();
  if (!value) return;
  const allSelected = el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0;
  if (!allSelected) return;
  e.preventDefault();
  const next = value + e.key;
  setValue(next);
  // Put the caret at the end after React re-renders.
  requestAnimationFrame(() => el.setSelectionRange(next.length, next.length));
}
