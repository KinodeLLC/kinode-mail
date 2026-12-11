import { hmail } from './bundled-hmail.js';

try {
  const result = await hmail('probe', '');
  console.log(`hMailServer COM is available (version ${result.version}).`);
} catch (error) {
  console.error(`hMailServer COM is unavailable: ${error.message}`);
  process.exitCode = 1;
}
