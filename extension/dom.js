// Tiny element builder. Text always goes in as text, never as markup.
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') continue;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((x) => x != null && x !== false));
  if (props && 'value' in props) e.value = props.value;
  return e;
}
const sw = (on, label, onclick) => el('button', { class: 's' + (on ? ' on' : ''), role: 'switch', 'aria-checked': String(!!on), 'aria-label': label, 'data-k': label, onclick }, el('span', null, el('i')));
function logo(size) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 38 32'); s.setAttribute('width', size); s.setAttribute('aria-hidden', 'true');
  for (const [d, f] of [['M3 19c5 1 8-1 10-4 1-2 1-3 1-5a7 7 0 0 1 14 0c0 2-1 4-2 5 5 1 8 5 8 9 0 3-3 6-8 6H15C8 30 4 25 3 19z', '#fff'], ['M27 7l9 2c1 2-1 4-4 4h-5z', '#f5bd1f'], ['M21.3 9a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 1 0-3.4 0z', '#0b5358']]) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('fill', f); s.append(p); }
  return s;
}
