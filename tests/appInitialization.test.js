import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';
import { STORAGE_UNAVAILABLE_MESSAGE } from '../src/store/safeStorage.js';

test('localStorage 读写全部抛错时应用初始化不抛异常并提示一次', async () => {
  const keys = ['localStorage', 'document', 'matchMedia'];
  const descriptors = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let vite;
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('SecurityError'); },
      removeItem() { throw new Error('SecurityError'); },
    } });
    globalThis.document = { hidden: false };
    globalThis.matchMedia = () => ({ matches: false });
    vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
    const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
    let html;
    assert.doesNotThrow(() => { html = renderToString(React.createElement(App)); });
    assert.equal(html.split(STORAGE_UNAVAILABLE_MESSAGE).length - 1, 1);
  } finally {
    await vite?.close();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
