#!/usr/bin/env node
// Prints the newest sign-in email a server with DEV_MAILBOX=true kept for an address.
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const file = join(process.env['DATA_DIR'] ?? '.var/data', 'badumching.sqlite')
const mail = new DatabaseSync(file, { readOnly: true })
	.prepare('SELECT code, link FROM mailbox WHERE email = ? ORDER BY id DESC')
	.get(process.argv[2] ?? '')
console.log(
	mail ? `code ${String(mail['code'])}\n${String(mail['link'])}` : 'No email for that address',
)
