// Run from nest-admin: node scripts/check-gateway-menu-permissions.cjs
// The seed runs against session-local temporary tables in read-only transactions.
// It never updates application tables or uses application sequences.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { Client } = require('pg')
require('dotenv').config({ path: ['.env.local', '.env.development', '.env'], quiet: true })

const client = new Client({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  connectionTimeoutMillis: 10000,
  application_name: 'gateway-permission-seed-temp-check',
})
const seed = fs.readFileSync(path.join(__dirname, '../deploy/sql/menu-permission-seed.sql'), 'utf8')
const keyUpgrade = fs.readFileSync(path.join(__dirname, '../deploy/sql/gateway-key-permissions-upgrade.sql'), 'utf8')
const taskSeed = fs.readFileSync(path.join(__dirname, '../deploy/sql/gateway_menu.sql'), 'utf8')

async function run() {
  await client.connect()
  try {
    // Define independent defaults: LIKE INCLUDING DEFAULTS would reuse public sequences.
    await client.query(`
      CREATE TEMP TABLE sys_menu (
        id serial PRIMARY KEY, parent_id integer, name varchar NOT NULL, path varchar, permission varchar,
        type smallint NOT NULL DEFAULT 0, icon varchar DEFAULT '', order_no integer DEFAULT 0,
        component varchar, is_ext boolean NOT NULL DEFAULT false, ext_open_mode smallint DEFAULT 1,
        keep_alive smallint DEFAULT 1, "show" smallint DEFAULT 1, active_menu varchar,
        status smallint DEFAULT 1, created_at timestamp DEFAULT now(), updated_at timestamp DEFAULT now()
      );
      CREATE TEMP TABLE sys_role_menus (
        role_id integer NOT NULL, menu_id integer NOT NULL REFERENCES sys_menu(id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, menu_id)
      );
      CREATE TEMP TABLE sys_role (id integer PRIMARY KEY, value varchar NOT NULL, status smallint NOT NULL);
      CREATE TEMP TABLE sys_task (
        id serial PRIMARY KEY, name varchar, service varchar, type integer, status integer, cron varchar,
        "limit" integer, every integer, data jsonb, job_opts jsonb, remark varchar,
        created_at timestamp, updated_at timestamp
      );
      SET search_path = pg_temp;
      SET default_transaction_read_only = on;
    `)
    const tables = await client.query(`SELECT c.relpersistence FROM pg_class c WHERE c.oid IN ('sys_menu'::regclass, 'sys_role_menus'::regclass)`)
    assert.equal(tables.rows.length, 2)
    assert.ok(tables.rows.every(row => row.relpersistence === 't'))
    await client.query(`
      INSERT INTO sys_role (id, value, status) VALUES (21, 'user', 1);
      INSERT INTO sys_menu (id, parent_id, path, name, permission, type) VALUES
        (1, NULL, '/gateway', 'old gateway', '', 0),
        (2, 1, '/gateway/channel', 'old service', '', 1),
        (3, 1, '/gateway/model', 'old models', 'gw:model:view', 1),
        (4, 1, '/gateway/grant', 'old grants', 'grant:view', 1),
        (5, 1, '/gateway/account', 'old account', 'gw:account:view', 1),
        (6, 1, '/gateway/key', 'old keys', '', 1),
        (7, 1, '/gateway/conversation-log', 'old logs', 'gw:conv:view', 1),
        (8, 1, '/gateway/audit', 'old audit', 'gw:audit:view', 1),
        (11, 3, NULL, 'old pricing', 'gw:model:edit', 2),
        (12, 2, NULL, 'duplicate pricing', 'gw:model:edit', 2),
        (13, 4, NULL, 'old grant manage', 'grant:manage', 2),
        (14, 6, NULL, 'personal keys', 'key:view', 2),
        (15, NULL, '/unrelated', 'unrelated', 'other:manage', 1);
      INSERT INTO sys_role_menus (role_id, menu_id) VALUES
        (10, 5), (11, 3), (12, 11), (13, 12), (15, 14), (16, 4), (16, 13), (17, 15), (18, 7), (19, 8), (20, 2);
      SELECT setval(pg_get_serial_sequence('sys_menu', 'id'), 100);
    `)
    const perms = async roleId => (await client.query(`
      SELECT DISTINCT m.permission FROM sys_role_menus rm JOIN sys_menu m ON m.id = rm.menu_id
       WHERE rm.role_id = $1 AND coalesce(m.permission, '') <> '' ORDER BY m.permission
    `, [roleId])).rows.map(row => row.permission)
    const snapshot = async () => (await client.query(`
      SELECT id, parent_id, path, permission, type, name FROM sys_menu ORDER BY id
    `)).rows
    const expected = new Map()
    for (const roleId of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]) expected.set(roleId, await perms(roleId))
    expected.set(20, ['gw:model:mine']) // Previously provided by the model-service menu itself.
    expected.set(15, ['key:create', 'key:view']) // Existing self users retain creation by default.
    expected.set(21, ['key:create', 'key:view', 'netdisk:review:list']) // Ordinary user also has existing own-file review access.

    await client.query(seed)
    for (const [roleId, permissions] of expected) assert.deepEqual(await perms(roleId), permissions, `role ${roleId} keeps its effective permissions`)
    for (const [id, parent] of [[11, '/gateway/channel'], [13, '/gateway/account']]) {
      const { rows } = await client.query('SELECT p.path FROM sys_menu m JOIN sys_menu p ON p.id = m.parent_id WHERE m.id = $1', [id])
      assert.equal(rows[0]?.path, parent, 'existing button IDs survive relocation')
    }
    assert.equal((await client.query('SELECT count(*)::integer n FROM sys_menu WHERE permission = \'gw:model:edit\'')).rows[0].n, 1)
    assert.equal((await client.query('SELECT count(*)::integer n FROM sys_role_menus rm JOIN sys_menu m ON m.id = rm.menu_id WHERE rm.role_id = 13 AND m.path = \'/gateway/channel\'')).rows[0].n, 1)
    assert.equal((await client.query('SELECT count(*)::integer n FROM sys_menu WHERE type = 1 AND path LIKE \'/gateway/%\' AND permission <> \'\'')).rows[0].n, 0)
    assert.deepEqual(await perms(15), ['key:create', 'key:view'], 'personal-view roles get default creation on first registration')
    assert.deepEqual(await perms(21), ['key:create', 'key:view', 'netdisk:review:list'], 'ordinary user does not get key management')
    const first = await snapshot()
    await client.query(seed)
    assert.deepEqual(await snapshot(), first, 'reruns neither duplicate nor replace menu IDs')
    for (const [roleId, permissions] of expected) assert.deepEqual(await perms(roleId), permissions)

    // Historical data: create is nested under a button, with a duplicate carrying another role grant.
    const createId = (await client.query('SELECT id FROM sys_menu WHERE permission = \'key:create\'')).rows[0].id
    await client.query('INSERT INTO sys_role (id, value, status) VALUES (22, \'Employee\', 1), (23, \'normall\', 0)')
    await client.query('UPDATE sys_menu SET parent_id = 14 WHERE id = $1', [createId])
    const duplicate = await client.query(`
      INSERT INTO sys_menu (parent_id, name, permission, type)
      VALUES (14, 'duplicate create', 'key:create', 2) RETURNING id
    `)
    await client.query('INSERT INTO sys_role_menus (role_id, menu_id) VALUES (22, $1)', [duplicate.rows[0].id])
    await client.query(seed)
    assert.deepEqual((await client.query('SELECT id, parent_id FROM sys_menu WHERE permission = \'key:create\'')).rows, [{ id: createId, parent_id: 6 }], 'nested and duplicate create buttons reuse the original ID under the page')
    assert.deepEqual(await perms(22), ['key:create'], 'duplicate node grants survive without adding other capabilities')
    const managers = () => client.query('SELECT role_id FROM sys_role_menus rm JOIN sys_menu m ON m.id = rm.menu_id WHERE permission = \'key:manage\' ORDER BY role_id')
    const previousManagers = (await managers()).rows
    await client.query(keyUpgrade)
    assert.deepEqual(await perms(22), ['key:create', 'key:view'], 'ordinary roles receive both personal permissions')
    assert.deepEqual(await perms(23), [], 'disabled roles are not granted permissions')
    assert.deepEqual((await managers()).rows, previousManagers, 'upgrade never adds cross-user key management')
    assert.deepEqual(await perms(17), ['other:manage'], 'unrelated role grants remain unchanged')
    const upgraded = (await client.query('SELECT * FROM sys_role_menus ORDER BY role_id, menu_id')).rows
    await client.query(keyUpgrade)
    assert.deepEqual((await client.query('SELECT * FROM sys_role_menus ORDER BY role_id, menu_id')).rows, upgraded, 'repeating this one-time upgrade does not duplicate grants')
    assert.deepEqual(await snapshot(), first, 'upgrade changes no unrelated menus or IDs')

    // A later deliberate revocation must survive subsequent seed runs.
    await client.query('DELETE FROM sys_role_menus WHERE role_id = 10 AND menu_id IN (SELECT id FROM sys_menu WHERE permission = \'gw:account:view\' AND type = 2)')
    await client.query('DELETE FROM sys_role_menus WHERE role_id = 20 AND menu_id IN (SELECT id FROM sys_menu WHERE permission = \'gw:model:mine\' AND type = 2)')
    await client.query('DELETE FROM sys_role_menus WHERE role_id = 21 AND menu_id IN (SELECT id FROM sys_menu WHERE permission = \'key:create\' AND type = 2)')
    await client.query(taskSeed)
    await client.query(taskSeed)
    await client.query(seed)
    assert.deepEqual(await snapshot(), first, 'task initialization does not recreate old menu definitions')
    assert.equal((await client.query('SELECT count(*)::integer n FROM sys_task')).rows[0].n, 4)
    assert.deepEqual(await perms(10), [])
    assert.deepEqual(await perms(20), [])
    assert.deepEqual(await perms(21), ['key:view', 'netdisk:review:list'], 'deliberate creation revocation survives reruns')
    assert.deepEqual(await perms(17), ['other:manage'])
    await client.query('DELETE FROM sys_role_menus; DELETE FROM sys_menu')
    await client.query(seed)
    assert.deepEqual(await perms(21), ['key:create', 'key:view', 'netdisk:review:list'], 'fresh registry grants the ordinary user personal defaults')
    assert.equal((await client.query('SELECT count(*)::integer n FROM sys_role_menus WHERE role_id <> 21')).rows[0].n, 0, 'fresh registry does not grant unrelated roles')
    console.log('PASS: temporary-table SQL migration, page-to-button grants, duplicate merging, stable IDs, ancestors, idempotence, fresh install and revocations surviving task initialization')
  }
  finally {
    await client.query('ROLLBACK').catch(() => {})
    await client.end()
  }
}
run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
