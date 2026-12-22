import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type Db = DatabaseSync

/** Opens the server's one database file in `dir`, or a private one in memory for `:memory:`. */
export function openDb(dir: string): Db {
	if (dir !== ':memory:') mkdirSync(dir, { recursive: true })
	const db = new DatabaseSync(dir === ':memory:' ? dir : join(dir, 'badumching.sqlite'))
	db.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA busy_timeout = 5000;
		-- One planner per account, as JSON text.
		CREATE TABLE IF NOT EXISTS planners (
			user_id TEXT PRIMARY KEY,
			text TEXT NOT NULL,
			updated_at INTEGER
		) STRICT;
		-- How many commands of each device's stream the planner holds.
		CREATE TABLE IF NOT EXISTS streams (
			user_id TEXT NOT NULL,
			stream TEXT NOT NULL,
			taken INTEGER NOT NULL,
			used_at INTEGER NOT NULL,
			PRIMARY KEY (user_id, stream)
		) STRICT;
		CREATE TABLE IF NOT EXISTS pictures (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL,
			type TEXT NOT NULL,
			bytes BLOB NOT NULL
		) STRICT;
		-- Sign-in emails of a server with DEV_MAILBOX=true and no RESEND_API_KEY.
		CREATE TABLE IF NOT EXISTS mailbox (
			id INTEGER PRIMARY KEY,
			email TEXT NOT NULL,
			code TEXT NOT NULL,
			link TEXT NOT NULL
		) STRICT;
	`)
	return db
}

/** Runs `fn` in one transaction. Everything in it is synchronous, so nothing else runs in between. */
export function transact<T>(db: Db, fn: () => T): T {
	db.exec('BEGIN IMMEDIATE')
	try {
		const result = fn()
		db.exec('COMMIT')
		return result
	} catch (e) {
		db.exec('ROLLBACK')
		throw e
	}
}
