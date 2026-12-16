// Bundles the app into dist/, ready for any static host.
import { build } from 'esbuild'; import fs from 'node:fs'; import crypto from 'node:crypto'; import sharp from 'sharp';
fs.rmSync('dist', { recursive: true, force: true }); fs.cpSync('public', 'dist', { recursive: true });
await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: 'safari15', outfile: 'dist/app.js' });
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0b4fa8"/><path d="M40 420 220 130l70 105 42-55 150 240z" fill="#fff"/><path d="m220 130 70 105-38 30-30-28-34 30-26-34z" fill="#bcd3f0"/><path d="M262 262c70 30-60 55 0 88s70 30 40 70" fill="none" stroke="#e0007a" stroke-width="22" stroke-linecap="round"/></svg>`);
for (const s of [180, 192, 512]) await sharp(svg).resize(s, s).png().toFile(`dist/icon-${s}.png`);
fs.writeFileSync('dist/.nojekyll', '');
const files = fs.readdirSync('dist', { recursive: true }).filter(f => fs.statSync('dist/' + f).isFile() && !f.startsWith('.') && f !== 'index.html').sort();
const h = crypto.createHash('sha256'); for (const f of ['index.html', ...files]) h.update(fs.readFileSync('dist/' + f)); h.update(fs.readFileSync('src/sw.js'));
fs.writeFileSync('dist/sw.js', fs.readFileSync('src/sw.js', 'utf8').replace('__VERSION__', h.digest('hex').slice(0, 10)).replace('__FILES__', JSON.stringify(['./', ...files])));
console.log('dist', (['index.html', ...files].reduce((s, f) => s + fs.statSync('dist/' + f).size, 0) / 1e6).toFixed(1) + ' MB');
