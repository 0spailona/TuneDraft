/**
 * Хелпер сборки gen/ для превью: tsc (entry-файлы, без tsconfig) не
 * переписывает расширения в относительных импортах — исходники пишутся
 * без '.js' (метро-стиль), а Node ESM требует его. Скрипт дозаписывает
 * '.js' ко всем относительным спецификаторам в from-импортах.
 *
 * Запуск: node design-preview/t2-zones/fix-imports.mjs <genDir>
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (root === undefined) {
  console.error('usage: node fix-imports.mjs <genDir>');
  process.exit(1);
}

let fixed = 0;
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(p);
      continue;
    }
    if (!entry.name.endsWith('.js')) continue;
    const before = readFileSync(p, 'utf8');
    const after = before.replace(/from '(\.[^']+)'/g, (m, spec) => {
      const base = join(dir, spec);
      if (spec.endsWith('.js')) {
        // Уже с расширением: chинимаем только промах мимо файла в директорию.
        return existsSync(base) ? m : `from '${spec.replace(/\.js$/, '/index.js')}'`;
      }
      if (existsSync(base + '.js')) return `from '${spec}.js'`;
      if (existsSync(join(base, 'index.js'))) return `from '${spec}/index.js'`;
      return m;
    });
    if (after !== before) {
      writeFileSync(p, after);
      fixed += 1;
      console.log(`+ '.js': ${p}`);
    }
  }
};
walk(root);
console.log(`исправлено файлов: ${fixed}`);
