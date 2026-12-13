// Guards the XSS filters in js/dom.js: run with `node --test tools/security.test.mjs` (Node 22+ loads js/dom.js as a module)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esc, safeUrl, safeHttpUrl, cssUrl, jsArg } from '../js/dom.js';

const PAYLOAD = `"'><img src=x onerror=alert(1)>`;

test('esc leaves no HTML special characters', () => {
  assert.doesNotMatch(esc(PAYLOAD), /[<>"']/);
});

test('safeUrl drops scripts, control-char bypasses, svg data URLs and other sites', () => {
  for (const bad of [
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '\x01javascript:alert(1)',
    'data:text/html,x',
    'data:image/svg+xml,<svg onload=alert(1)>',
    '//evil.com/a',
    '/\\evil.com'
  ]) {
    assert.equal(safeUrl(bad), '', bad);
  }
  assert.equal(safeUrl('https://a.com/x.jpg'), 'https://a.com/x.jpg');
  assert.equal(safeUrl('data:image/png;base64,abc'), 'data:image/png;base64,abc');
});

test('safeHttpUrl accepts only clean http(s) URLs and keeps query params unescaped', () => {
  assert.equal(safeHttpUrl('https://a.com/x?a=1&b=2'), 'https://a.com/x?a=1&b=2');
  for (const bad of ['java\tscript:alert(1)', 'data:image/png;base64,abc', '/relative/path', '//evil.com']) {
    assert.equal(safeHttpUrl(bad), '', bad);
  }
});

test('cssUrl cannot close url() or the attribute and blocks svg/control chars', () => {
  assert.equal(cssUrl("a.jpg');x"), '');
  assert.equal(cssUrl('javascript:alert(1)'), '');
  assert.equal(cssUrl('data:image/svg+xml,<svg/>'), '');
  assert.equal(cssUrl('https://a.com/x\n.jpg'), '');
  assert.doesNotMatch(cssUrl(`https://a.com/x');background:url('//evil" onmouseover="x`), /['"()\s<>]/);
});

test('jsArg keeps the value inside a JS string in an onclick', () => {
  const out = jsArg("x');alert(1);//");
  assert.doesNotMatch(out, /['"]/);
  // what the browser hands to the handler after decoding the attribute is a plain JSON string
  assert.equal(JSON.parse(out.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')), "x');alert(1);//");
});
