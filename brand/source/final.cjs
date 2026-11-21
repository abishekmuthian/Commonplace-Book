// Builds the final brand files in ../ (and ../../public favicons) from gen.cjs + fonts.cjs output.
// Usage: node gen.cjs out && node fonts.cjs font-options && node final.cjs
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const B = path.join(__dirname, '..'), PUB = path.join(__dirname, '../../public');
fs.mkdirSync(B + '/icons', { recursive: true });
const mark = fs.readFileSync(__dirname + '/out/a-colors/logo-a-6-highlighter-mono.svg', 'utf8');
const lockup = fs.readFileSync(__dirname + '/font-options/logo-with-name-indie-flower.svg', 'utf8');
const inner = mark.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const square = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="26 92 460 460" width="512" height="512">${inner}</svg>\n`;
fs.writeFileSync(B + '/commonplace-book-logo.svg', mark);
fs.writeFileSync(B + '/commonplace-book-logo-with-name.svg', lockup);
fs.writeFileSync(B + '/commonplace-book-icon-square.svg', square);
fs.writeFileSync(PUB + '/favicon.svg', square);
(async () => {
  const b = await chromium.launch();
  async function shot(svg, w, h, file, bg) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    const s = svg.replace(/width="\d+" height="\d+"/, `width="${w}" height="${h}"`);
    await p.setContent(`<html><body style="margin:0;background:${bg || 'transparent'}">${s}</body></html>`);
    await p.screenshot({ path: file, omitBackground: !bg }); await p.close();
  }
  await shot(mark, 1024, 926, B + '/commonplace-book-logo.png');
  await shot(mark, 1024, 926, B + '/commonplace-book-logo-white-bg.png', '#fff');
  await shot(lockup, 2120, 880, B + '/commonplace-book-logo-with-name.png');
  await shot(lockup, 2120, 880, B + '/commonplace-book-logo-with-name-white-bg.png', '#fff');
  for (const n of [16, 32, 48, 180, 192, 512]) await shot(square, n, n, `${B}/icons/icon-${n}.png`, n === 180 ? '#fff' : null);
  fs.copyFileSync(`${B}/icons/icon-16.png`, PUB + '/favicon-16.png');
  fs.copyFileSync(`${B}/icons/icon-32.png`, PUB + '/favicon-32.png');
  fs.copyFileSync(`${B}/icons/icon-180.png`, PUB + '/apple-touch-icon.png');
  await b.close();
})();
