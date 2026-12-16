// Operator CLI: pnpm import:academic <folder> --institution <CODE> [--commit]
// Reads <folder>/<name>.csv for each name in FILE_ORDER (missing files are skipped). Dry run unless --commit.
import { parseArgs } from 'node:util';
import { importAcademicData, readCsvFolder } from '../src/imports/academic-import.js';
import { prisma } from '../src/prisma/client.js';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { institution: { type: 'string' }, commit: { type: 'boolean', default: false } } });
const [dir] = positionals;
if (!dir || !values.institution) {
  console.error('Usage: pnpm import:academic <folder> --institution <CODE> [--commit]');
  process.exit(2);
}

const report = await importAcademicData(values.institution, readCsvFolder(dir), { commit: values.commit });
for (const [file, c] of Object.entries(report.counts)) console.log(`${file.padEnd(12)} created ${c.created}, updated ${c.updated}`);
for (const e of report.errors) console.log(`ERROR ${e.file}.csv row ${e.row}: ${e.message}`);
console.log(
  report.committed
    ? `Committed. ${report.invitedFaculty.length} new faculty invited by email.`
    : report.errors.length
      ? `Nothing saved: fix the ${report.errors.length} error(s) above and rerun.`
      : 'Dry run OK, nothing saved. Rerun with --commit to apply.',
);
await prisma.$disconnect();
process.exit(report.errors.length ? 1 : 0);
