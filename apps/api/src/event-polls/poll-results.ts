/** 052 EARS-8 — whole percent of the voters; rounding is never adjusted to 100. */
export function percentOfVoters(votes: number, voters: number): number {
  return voters === 0 ? 0 : Math.round((votes * 100) / voters);
}
