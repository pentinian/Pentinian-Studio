// Lets a plain `node` test import the app's TypeScript the way the app does.
//
// Node runs .ts files itself (type stripping), but it does not know the app's
// "@/..." alias or that "./key" means "./key.ts"; Next's bundler supplies both.
// Importing this file first teaches Node the same two rules, for the test run
// only. Nothing in the app imports it, and it changes no setting anywhere.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

registerHooks({
  resolve(specifier, context, next) {
    let target = null;
    if (specifier.startsWith('@/')) target = resolve(ROOT, specifier.slice(2));
    else if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      target = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (target && !/\.(m?js|ts|json)$/.test(target)) {
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        if (existsSync(target + ext)) return next(pathToFileURL(target + ext).href, context);
      }
    }
    if (target && specifier.startsWith('@/')) return next(pathToFileURL(target).href, context);
    return next(specifier, context);
  },
});
