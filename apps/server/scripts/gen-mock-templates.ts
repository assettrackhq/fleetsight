// Writes the demo's copies of the template and field catalogues. The demo answers with no server
// behind it, so it needs them as data; a test fails when this output and the files on disk disagree.
import { writeFileSync } from 'node:fs';
import {
  MOCK_FIELDS_PATH,
  MOCK_TEMPLATES_PATH,
  mockFields,
  mockTemplates,
} from '../src/domain/dashboards/index.js';

writeFileSync(MOCK_TEMPLATES_PATH, mockTemplates());
writeFileSync(MOCK_FIELDS_PATH, mockFields());
console.log(`wrote ${MOCK_TEMPLATES_PATH} and ${MOCK_FIELDS_PATH}`);
