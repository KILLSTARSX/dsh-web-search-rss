// Tests must not read the user's real config.json / debug output.
// --import this file first so both paths point at isolated temp files.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const cfg = join(tmpdir(), 'dsh-web-search-rss-test-' + process.pid + '.json')
for (const p of [cfg]) rmSync(p, { force: true })
process.env.DSH_WEB_SEARCH_RSS_CONFIG = cfg
