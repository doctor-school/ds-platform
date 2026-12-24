import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  eventClassificationSql,
  type TestEventAudience,
} from "./event-classification.js";
import { deleteEventFixture } from "./fixture-cleanup.js";
import { deleteProjectResults, seedProjectResult } from "./project-results.js";

export const INVESTOR = "03200000-0000-4000-8000-000000000001";
export const CLINICAL_BASE = "03200000-0000-4000-8000-000000000002";
export const RETIRED = { status: "retired", deleted_at: new Date() };
const PUBLISHED = {
  status: "published",
  first_published_at: new Date("2026-01-15T00:00:00Z"),
};

interface Row {
  id: string;
  slug: string;
}

/**
 * The rows of the 032 partner reads — the page (`public-partner-page`) and the
 * catalogue (`public-partner-list`): organisations with their projects, events
 * and experts, and the removal of all of them.
 */
export function partnerRows(pool: pg.Pool) {
  const ids = {
    organisations: [] as string[],
    projects: [] as string[],
    experts: [] as string[],
    events: [] as string[],
    roles: [] as string[],
  };

  async function insert(
    table: string,
    row: Record<string, unknown>,
  ): Promise<string> {
    const cols = Object.keys(row);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO ${table} (${cols.join(", ")})
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(row),
    );
    return rows[0]!.id;
  }

  async function organisation(row: Record<string, unknown> = {}): Promise<Row> {
    const slug = `o-5006-${randomUUID()}`;
    const id = await insert("organisations", {
      slug,
      title: "Партнёр 5006",
      ...PUBLISHED,
      ...row,
    });
    ids.organisations.push(id);
    return { id, slug };
  }

  /** A project with a result, linked to the organisation unless told otherwise. */
  async function project(
    organisationId: string,
    row: Record<string, unknown> = {},
    opts: { link?: Record<string, unknown>; result?: boolean } = {},
  ): Promise<Row> {
    const slug = `p-5006-${randomUUID()}`;
    const id = await insert("projects", {
      slug,
      stage: "running",
      default_audience: "doctors",
      title: "Проект 5006",
      ...PUBLISHED,
      ...row,
    });
    ids.projects.push(id);
    if (opts.result !== false) await seedProjectResult(pool, id);
    await insert("project_organisations", {
      project_id: id,
      organisation_id: organisationId,
      role_id: INVESTOR,
      ...opts.link,
    });
    return { id, slug };
  }

  async function event(
    organisationId: string | null,
    state: string,
    offset: number,
    opts: {
      audience?: TestEventAudience;
      title?: string;
      row?: Record<string, unknown>;
      link?: Record<string, unknown>;
    } = {},
  ): Promise<string> {
    const row: Record<string, unknown> = {
      slug: `e-5006-${randomUUID()}`,
      title: opts.title ?? "Эфир 5006",
      school: "Кардиология",
      starts_at: new Date(Date.now() + offset),
      duration_min: 90,
      state,
      ...opts.row,
    };
    const cols = Object.keys(row);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO events (${cols.join(", ")}, kind_id, audience)
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, ${eventClassificationSql(opts.audience)})
       RETURNING id`,
      Object.values(row),
    );
    const id = rows[0]!.id;
    ids.events.push(id);
    if (organisationId) {
      await insert("event_organisations", {
        event_id: id,
        organisation_id: organisationId,
        role_id: INVESTOR,
        ...opts.link,
      });
    }
    return id;
  }

  /** Experts are ordered by first publish: `order` is that day of 2020. */
  async function expert(
    familyName: string,
    order: number,
    on: { projects?: string[]; events?: string[] },
    row: Record<string, unknown> = {},
    link: Record<string, unknown> = {},
  ): Promise<Row> {
    const slug = `x-5006-${randomUUID()}`;
    const id = await insert("experts", {
      slug,
      family_name: familyName,
      given_name: "Вера",
      status: "published",
      first_published_at: new Date(Date.UTC(2020, 0, order)),
      ...row,
    });
    ids.experts.push(id);
    for (const projectId of on.projects ?? []) {
      await insert("project_experts", {
        project_id: projectId,
        expert_id: id,
        role: "member",
        ...link,
      });
    }
    for (const eventId of on.events ?? []) {
      await insert("event_experts", {
        event_id: eventId,
        expert_id: id,
        position: order,
        ...link,
      });
    }
    return { id, slug };
  }

  /** A role of the book, held by the named organisations. */
  async function role(
    title: string,
    holders: readonly string[],
    row: Record<string, unknown> = {},
  ): Promise<Row> {
    const slug = `r-5006-${randomUUID()}`;
    const id = await insert("organisation_roles", { slug, title, ...row });
    ids.roles.push(id);
    for (const holder of holders) await assign(holder, id);
    return { id, slug };
  }

  async function assign(organisationId: string, roleId: string): Promise<void> {
    await pool.query(
      "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
      [organisationId, roleId],
    );
  }

  async function cleanup(): Promise<void> {
    const own = {
      organisations: ids.organisations.splice(0),
      projects: ids.projects.splice(0),
      experts: ids.experts.splice(0),
    };
    const drop = (table: string, column: string, list: string[]) =>
      pool.query(`DELETE FROM ${table} WHERE ${column} = ANY($1)`, [list]);
    await drop("event_organisations", "organisation_id", own.organisations);
    await drop("project_organisations", "organisation_id", own.organisations);
    await drop(
      "organisation_role_assignments",
      "organisation_id",
      own.organisations,
    );
    await drop("event_experts", "expert_id", own.experts);
    await drop("project_experts", "expert_id", own.experts);
    for (const id of ids.events.splice(0)) await deleteEventFixture(pool, id);
    await deleteProjectResults(pool, own.projects);
    await drop("projects", "id", own.projects);
    await drop("experts", "id", own.experts);
    await drop("organisations", "id", own.organisations);
    await drop("organisation_roles", "id", ids.roles.splice(0));
  }

  return { organisation, project, event, expert, role, assign, cleanup };
}
