import * as A from '../state/actions';
import { getState } from '../state/store';

/** Focus the search box, showing the toolbar first if it is hidden. */
export function focusSearch() {
  const focus = () => (document.getElementById('global-search') as HTMLInputElement | null)?.focus();
  if (getState().tools.toolbarHidden) {
    A.setTools({ toolbarHidden: false });
    requestAnimationFrame(focus);
  } else focus();
}
