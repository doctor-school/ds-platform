import * as dbSchema from "@ds/db";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

/** Every column of the exported schema with a foreign key to `files`, as `table.column`, sorted. */
export function schemaFileLinks(): string[] {
  const linking = new Set<string>();
  for (const value of Object.values(dbSchema)) {
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    for (const foreignKey of config.foreignKeys) {
      const { columns, foreignTable } = foreignKey.reference();
      if (foreignTable !== dbSchema.files) continue;
      for (const column of columns)
        linking.add(`${config.name}.${column.name}`);
    }
  }
  return [...linking].sort();
}
