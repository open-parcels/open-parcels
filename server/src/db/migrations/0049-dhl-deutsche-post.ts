import { sql, type Kysely } from "kysely";
import { inTransaction } from "../atomic.js";

/** Told the install service whether `dhl` was installed; migration 0063 removes it again. */
const DHL_INSTALLED_SETTING = "migration_0049_dhl_installed";

/** The provider that DHL and Deutsche Post became (TODO §0c, owner 2026-12-09). */
const MERGED = "dhl_deutsche_post";
/** `deutsche_post` was never released; a development server may have it. */
const MERGED_FROM = ["dhl", "deutsche_post"] as const;

interface VocabRow {
  provider: string;
  kind: string;
  key: string;
  first_seen_at: string;
  last_seen_at: string;
  count: number;
}

/**
 * DHL and Deutsche Post become one provider, `dhl_deutsche_post`, and every row naming one of the
 * two moves to it: parcels, returns, connections (their encrypted sign-in data is bound to the
 * connection's id, not its provider, so a signed-in account stays signed in), jobs, the unknown
 * status texts (merged), the providers an inbox mutes, and the "Enable theme" switch.
 *
 * The switch becomes one per theme, since a provider may ship several (`carrier_theme_overrides`):
 * a provider's row in `carrier_themes` still switches all its themes on, and an override decides
 * one theme. The connection triggers set the provider's row as before and clear its overrides.
 * DHL's switch now covers both themes, so a server that showed the DHL theme shows Deutsche Post's
 * too.
 *
 * The old `dhl` provider's install row goes; the starter copy installs the merged provider on the
 * next start (a new id), and the install service sweeps the old folder. Events already sent and
 * notifications keep the id they had.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const from = sql.join([...MERGED_FROM]);
  await inTransaction(db, async () => {
    await mergeTwinParcels(db, from);
    await sql`update parcels set carrier = ${MERGED} where carrier in (${from})`.execute(db);
    await sql`update returns set carrier = ${MERGED} where carrier in (${from})`.execute(db);
    await sql`update connections set provider = ${MERGED} where provider in (${from})`.execute(db);
    await sql`update jobs set provider = ${MERGED} where provider in (${from})`.execute(db);
    await mergeVocab(db, from);
    await moveMutedProviders(db);
    await sql`
      insert or ignore into carrier_themes (provider)
      select ${MERGED} from carrier_themes where provider in (${from})
    `.execute(db);
    await sql`delete from carrier_themes where provider in (${from})`.execute(db);
    // Whether dhl was installed: if not (the user uninstalled it), the install service of that
    // time marked the new provider and its new theme seeded without installing them.
    await sql`
      insert into settings (key, value, updated_at)
      select ${DHL_INSTALLED_SETTING}, 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      where exists (select 1 from installs where kind = 'provider' and id = 'dhl')
    `.execute(db);
    await sql`delete from installs where kind = 'provider' and id in (${from})`.execute(db);
    await themeOverrides(db);
  });
}

/**
 * Parcels of the old ids (or the merged one) that share a tracking number would break the unique
 * carrier and number: they become one, the row seen first. Every row naming the other moves to it
 * (a row that would then be a duplicate goes), the kept row takes its label and manual status when
 * it has none, then the other is deleted.
 */
async function mergeTwinParcels(
  db: Kysely<unknown>,
  from: ReturnType<typeof sql.join>,
): Promise<void> {
  const twins = (
    await sql<{ id: string; tracking_number: string }>`
      select id, tracking_number from parcels
      where carrier in (${from}) or carrier = ${MERGED}
      order by tracking_number, first_seen_at, id
    `.execute(db)
  ).rows;
  const tables = (
    await sql<{ name: string }>`
      select m.name from sqlite_master m, pragma_table_info(m.name) p
      where m.type = 'table' and p.name = 'parcel_id' order by m.name
    `.execute(db)
  ).rows.map((row) => row.name);
  let kept: { id: string; tracking_number: string } | undefined;
  for (const parcel of twins) {
    if (kept?.tracking_number !== parcel.tracking_number) {
      kept = parcel;
      continue;
    }
    for (const table of tables) {
      const t = sql.table(table);
      await sql`update or ignore ${t} set parcel_id = ${kept.id} where parcel_id = ${parcel.id}`.execute(
        db,
      );
      await sql`delete from ${t} where parcel_id = ${parcel.id}`.execute(db);
    }
    await sql`
      update parcels set
        label = coalesce(label, (select label from parcels where id = ${parcel.id})),
        manual_status = coalesce(manual_status,
          (select manual_status from parcels where id = ${parcel.id})),
        manual_at = coalesce(manual_at, (select manual_at from parcels where id = ${parcel.id}))
      where id = ${kept.id}
    `.execute(db);
    await sql`delete from parcels where id = ${parcel.id}`.execute(db);
  }
}

/** The unknown texts of the old ids, added to the merged provider's. */
async function mergeVocab(db: Kysely<unknown>, from: ReturnType<typeof sql.join>): Promise<void> {
  const rows = (
    await sql<VocabRow>`
      select provider, kind, key, first_seen_at, last_seen_at, count from unknown_vocab
      where provider in (${from}) or provider = ${MERGED}
    `.execute(db)
  ).rows;
  const merged = new Map<string, VocabRow>();
  for (const row of rows) {
    const id = `${row.kind}\u0000${row.key}`;
    const seen = merged.get(id);
    merged.set(
      id,
      seen === undefined
        ? { ...row, provider: MERGED }
        : {
            ...seen,
            first_seen_at:
              row.first_seen_at < seen.first_seen_at ? row.first_seen_at : seen.first_seen_at,
            last_seen_at:
              row.last_seen_at > seen.last_seen_at ? row.last_seen_at : seen.last_seen_at,
            count: seen.count + row.count,
          },
    );
  }
  await sql`delete from unknown_vocab where provider in (${from}) or provider = ${MERGED}`.execute(
    db,
  );
  for (const row of merged.values()) {
    await sql`
      insert into unknown_vocab (provider, kind, key, first_seen_at, last_seen_at, count)
      values (${row.provider}, ${row.kind}, ${row.key}, ${row.first_seen_at},
        ${row.last_seen_at}, ${row.count})
    `.execute(db);
  }
}

/** An inbox's `mutedProviders` naming an old id names the merged provider. */
async function moveMutedProviders(db: Kysely<unknown>): Promise<void> {
  const inboxes = (
    await sql<{ id: string; config: string }>`
      select id, config from connections
      where kind = 'mail' and json_valid(config)
        and json_type(config, '$.mutedProviders') = 'array'
    `.execute(db)
  ).rows;
  for (const inbox of inboxes) {
    const config = JSON.parse(inbox.config) as { mutedProviders: unknown[] };
    const muted = config.mutedProviders;
    if (!muted.some((id) => (MERGED_FROM as readonly unknown[]).includes(id))) continue;
    const moved = [
      ...new Set(
        muted.map((id) => ((MERGED_FROM as readonly unknown[]).includes(id) ? MERGED : id)),
      ),
    ];
    await sql`update connections set config = ${JSON.stringify({ ...config, mutedProviders: moved })}
      where id = ${inbox.id}`.execute(db);
  }
}

/** One switch per theme: the overrides table, and the triggers that clear it. */
async function themeOverrides(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table carrier_theme_overrides (
      provider text not null,
      theme text not null,
      enabled integer not null,
      primary key (provider, theme)
    )
  `.execute(db);
  await sql`drop trigger carrier_theme_on_connection_added`.execute(db);
  await sql`drop trigger carrier_theme_off_last_connection_deleted`.execute(db);
  await sql`
    create trigger carrier_theme_on_connection_added after insert on connections
    begin
      insert or ignore into carrier_themes (provider) values (new.provider);
      delete from carrier_theme_overrides where provider = new.provider;
    end
  `.execute(db);
  await sql`
    create trigger carrier_theme_off_last_connection_deleted after delete on connections
    when not exists (select 1 from connections where provider = old.provider)
    begin
      delete from carrier_themes where provider = old.provider;
      delete from carrier_theme_overrides where provider = old.provider;
    end
  `.execute(db);
}
