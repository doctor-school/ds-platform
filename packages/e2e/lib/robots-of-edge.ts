/**
 * What the edge in front of a host says to crawlers by itself. The staging edge
 * forbids the whole stand to them (`staging_guard` in
 * `infra/deploy/compose/stg-infra/Caddyfile`) and asks for a password, so a
 * request without one is answered by the edge and never reaches the storefront.
 * A host that lets it through has no such edge, and nothing is set aside for it.
 *
 * The edge adds its line to the answer of the storefront and takes none away: a
 * page that forbids nothing itself carries exactly these values.
 */
export async function robotsOfEdge(address: string): Promise<string[]> {
  const answer = await fetch(address, { redirect: "manual" });
  await answer.body?.cancel();
  const refusedByEdge =
    answer.status === 401 &&
    /^basic\b/i.test(answer.headers.get("www-authenticate") ?? "");
  const own = refusedByEdge ? answer.headers.get("x-robots-tag") : null;
  return own === null ? [] : [own];
}
