// Inlines src/ into one offline HTML file: "IDS Log Extractor.html" (next to this tools folder)
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');
let html = rd('template.html');
const put = (marker, content) => {
  const i = html.indexOf(marker); if (i < 0) throw new Error('missing ' + marker);
  html = html.slice(0, i) + content.replace(/<\/script/gi, '<\\/script') + html.slice(i + marker.length);
};
put('/*CSS*/', rd('style.css'));
put('/*PARSER*/', rd('parser.js'));
put('/*APP*/', rd('app.js'));
if (/https?:\/\/(?!www\.w3\.org)/.test(html.replace(/\/\/[^\n]*\n/g, ''))) console.warn('note: a URL string is present in the build (check it is not loaded)');
const out = path.join(root, 'IDS Log Extractor.html');
fs.writeFileSync(out, html);
console.log('wrote', out, (html.length / 1024).toFixed(0) + ' KB');
