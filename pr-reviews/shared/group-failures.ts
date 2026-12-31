import type { PrRow } from "./dashboard";

// One cause, for example an expired login, can fail many reviews. It is one task for the user.
export function groupFailures(rows: PrRow[]): PrRow[][] {
  const groups = new Map<string, PrRow[]>();
  for (const row of rows) {
    const cause = row.dismissible ? row.reason : row.key;
    groups.set(cause, [...(groups.get(cause) ?? []), row]);
  }
  return [...groups.values()];
}
