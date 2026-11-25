import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const androidAppDir = path.join(rootDir, 'android', 'app');

const srcJson = path.join(rootDir, 'public', 'assets', 'aistudio', 'google-services__2__e8b497c0.json');
const destJson = path.join(androidAppDir, 'google-services.json');

if (fs.existsSync(srcJson)) {
  fs.copyFileSync(srcJson, destJson);
  console.log('[update-google-services] Successfully copied uploaded google-services.json to android/app/google-services.json');
} else {
  console.warn('[update-google-services] Source google-services json not found at:', srcJson);
}
