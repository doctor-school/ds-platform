/**
 * The text of a list's search field beside the query the list is read by.
 *
 * The query holds the text trimmed, and it catches up with a commit late: an
 * address is written in a transition. Handing the query back to the field would
 * take away the space after a word, or everything typed since (051 EARS-5).
 */
export interface SearchText {
  /** What the field shows. */
  readonly text: string;
  /** Queries handed to the list that it has not shown yet, oldest first. */
  readonly sent: readonly string[];
  /** The query the list showed last. */
  readonly seen: string;
}

export const searchText = (query: string): SearchText => ({
  text: query,
  sent: [],
  seen: query,
});

/** The field commits a text: its query is on the way to the list. */
export function sendQuery(state: SearchText, text: string): SearchText {
  const query = text.trim();
  const target = state.sent.at(-1) ?? state.seen;
  return {
    ...state,
    text,
    sent: query === target ? state.sent : [...state.sent, query],
  };
}

/** The list shows a query: one the field sent, or a change from outside. */
export function followQuery(state: SearchText, query: string): SearchText {
  if (query === state.seen) return state;
  const at = state.sent.indexOf(query);
  return at < 0
    ? searchText(query)
    : { ...state, sent: state.sent.slice(at + 1), seen: query };
}
