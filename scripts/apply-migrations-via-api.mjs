#!/usr/bin/env node
// Compatibility entry; environment and project ref are now explicit, with no production fallback.
import { runMigrationCli } from './lib/migrationCli.mjs';
await runMigrationCli({ transport: 'api' });
