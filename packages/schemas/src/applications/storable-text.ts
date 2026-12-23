/**
 * Text Postgres can store: no NUL character and no lone surrogate. `jsonb`
 * refuses both, and the query that fails on them would fail with the form's
 * values in its parameters.
 */
export const storable = (text: string) =>
  !text.includes("\0") && !/\p{Surrogate}/u.test(text);
export const storableForm = {
  message: "must not carry a NUL or a lone surrogate",
};
