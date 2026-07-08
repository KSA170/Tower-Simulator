// Bundles src/ into two self-contained files:
//   dist/index.html    — full standalone page (open directly in a browser)
//   dist/artifact.html — same app without the document skeleton (for hosts
//                        that wrap the fragment in their own <html>/<body>)
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  logLevel: 'info',
});

const js = result.outputFiles[0].text;
const css = readFileSync('src/style.css', 'utf8');
const page = readFileSync('src/page.html', 'utf8');

mkdirSync('dist', { recursive: true });

const fragment = `<title>Tower Simulator</title>
<style>
${css}
</style>
${page}
<script>
${js}
</script>
`;

writeFileSync('dist/artifact.html', fragment);

writeFileSync(
  'dist/index.html',
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Tower Simulator</title>
<style>
${css}
</style>
</head>
<body>
${page}
<script>
${js}
</script>
</body>
</html>
`
);

console.log('built dist/index.html and dist/artifact.html');
