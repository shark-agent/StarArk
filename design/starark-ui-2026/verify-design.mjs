import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./starark-design.html', import.meta.url), 'utf8');
const script = source.match(/<script>([\s\S]*?)<\/script>/)?.[1];
if (!script) throw new Error('Design script missing');
class Element {
  children = [];
  handlers = {};
  style = { setProperty() {} };
  value = '';
  textContent = '';
  innerHTML = '';
  appendChild(child) { this.children.push(child); }
  addEventListener(type, callback) { this.handlers[type] = callback; }
}
const stage = new Element();
const picker = new Element();
const caption = new Element();
const theme = new Element();
const root = new Element();
root.querySelector = selector => ({ '#sa-stage': stage, '#sa-page': picker, '#sa-caption': caption, '#sa-theme': theme })[selector];
const context = {
  document: { getElementById: id => id === 'sa-design' ? root : null, createElement: () => new Element() },
  window: { addEventListener() {} },
};
vm.runInNewContext(script, context, { timeout: 2000 });
const pages = picker.children.flatMap(group => group.children);
const valid = new Set(pages.map(page => page.value));
const rendered = [];
for (const page of pages) {
  picker.value = page.value;
  picker.handlers.change();
  if (!stage.innerHTML.includes('sa-window')) throw new Error(`No app shell: ${page.value}`);
  if (!caption.textContent.includes(page.textContent)) throw new Error(`Wrong page caption: ${page.value}`);
  if (stage.innerHTML.includes('undefined')) throw new Error(`Undefined output: ${page.value}`);
  for (const link of stage.innerHTML.matchAll(/data-go="([^"]+)"/g)) {
    if (!valid.has(link[1])) throw new Error(`Broken navigation ${link[1]} on ${page.value}`);
  }
  rendered.push({ id: page.value, name: page.textContent, bytes: Buffer.byteLength(stage.innerHTML) });
}
theme.handlers.click();
if (root.style.colorScheme !== 'dark') throw new Error('Dark theme toggle failed');
theme.handlers.click();
if (root.style.colorScheme !== 'light') throw new Error('Light theme toggle failed');
if (/\bfetch\s*\(|XMLHttpRequest|WebSocket\s*\(/.test(script)) throw new Error('Unexpected network behavior');
console.log(JSON.stringify({ checkedPages: rendered.length, navigation: 'passed', themes: 'passed', network: 'none', pages: rendered }, null, 2));
