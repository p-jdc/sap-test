// Runs the environment preflight (preflight.ts) and prints its result as JSON on standard output.
// The test app starts it for the home page (src/lib/server/preflight.ts), with the settings a run
// gets, the run's target among them:
//
//   bun sap-plugin/preflight-report.ts
//
// What the app's settings leave out comes from the test project's environment file, as in a run
// (dotenv, like playwright.config.ts). The output names services, test user ids and catalog keys
// with a code per problem: no value of the system, no user name and no password, and no error
// message, which could quote one.
import 'dotenv/config';
import { applyTarget } from './landscape';
import type { PreflightReport } from './preflight-problems';
import { preflight } from './preflight';
import { systemsInFile } from './systems';

// The target's values under the systems' plain setting names, as playwright.config.ts does.
applyTarget(systemsInFile());
const report: PreflightReport = { checkedAt: new Date().toISOString(), groups: await preflight() };
// Ends once the answer is out: a request still waiting after its check gave up must not keep the
// program running.
process.stdout.write(JSON.stringify(report), () => process.exit(0));
