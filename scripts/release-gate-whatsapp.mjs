#!/usr/bin/env node
/**
 * Gate local de regressão — WhatsApp (BoxGestor)
 *
 * Uso:
 *   node scripts/release-gate-whatsapp.mjs
 *   node scripts/release-gate-whatsapp.mjs --dist dist --supabase-ref fgarivlagocabyumniiz
 *
 * Falha (exit 1) se qualquer asserção crítica falhar.
 * Não substitui testes em dispositivo real / PWA instalada.
 */

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

function argValue(flag, fallback = null) {
  const i = process.argv.indexOf(flag)
  if (i === -1 || i + 1 >= process.argv.length) return fallback
  return process.argv[i + 1]
}

const distDir = path.resolve(root, argValue('--dist', 'dist'))
const expectedRef = argValue('--supabase-ref', null)
const skipBundle = process.argv.includes('--skip-bundle')

const failures = []
const notes = []

function fail(msg) {
  failures.push(msg)
  console.error(`FAIL  ${msg}`)
}
function ok(msg) {
  console.log(`OK    ${msg}`)
}
function note(msg) {
  notes.push(msg)
  console.log(`NOTE  ${msg}`)
}

function read(file) {
  return fs.readFileSync(file, 'utf8')
}

function findFirst(globPrefix, dir = distDir) {
  if (!fs.existsSync(dir)) return null
  const assets = path.join(dir, 'assets')
  if (!fs.existsSync(assets)) return null
  const hit = fs.readdirSync(assets).find((f) => f.startsWith(globPrefix) && f.endsWith('.js'))
  return hit ? path.join(assets, hit) : null
}

// 1) Unit / static assertions already maintained with the hotfix
console.log('=== 1) scripts/test-whatsapp-url.mjs ===')
const unit = spawnSync(process.execPath, [path.join(root, 'scripts', 'test-whatsapp-url.mjs')], {
  cwd: root,
  encoding: 'utf8',
})
if (unit.status !== 0) {
  fail(`test-whatsapp-url.mjs exit=${unit.status}\n${unit.stdout}\n${unit.stderr}`)
} else {
  ok('28 asserções (test-whatsapp-url.mjs)')
}

// 2) Source-level guards (prevents shipping the known regression)
console.log('=== 2) Source guards ===')
const servicePath = path.join(root, 'src', 'services', 'comunicacao', 'whatsapp.service.ts')
const plataformaPath = path.join(root, 'src', 'lib', 'plataforma.ts')
if (!fs.existsSync(servicePath)) fail('missing whatsapp.service.ts')
if (!fs.existsSync(plataformaPath)) fail('missing plataforma.ts')

const service = fs.existsSync(servicePath) ? read(servicePath) : ''
const plataforma = fs.existsSync(plataformaPath) ? read(plataformaPath) : ''

if (!/about:blank/.test(service)) fail('source: opening must use about:blank (real Window handle)')
else ok('source: about:blank present')

// Fallback that navigates the CURRENT tab (the original bug)
if (/window\.location\.(href|assign|replace)\s*=/.test(service)) {
  // Allow popup.location.href = url (new tab only)
  const withoutPopupNav = service.replace(/popup\.location\.href\s*=\s*url/g, '')
  if (/window\.location\.(href|assign|replace)\s*=/.test(withoutPopupNav)) {
    fail('source: forbidden current-tab navigation fallback (window.location.*)')
  } else {
    ok('source: only popup.location.href navigation (not current tab)')
  }
} else {
  ok('source: no window.location.* assignment')
}

// Classic noopener null-trap pattern: open(url, ..., 'noopener') || location
if (/window\.open\([^)]*noopener[^)]*\)\s*\|\|/.test(service)) {
  fail('source: window.open(...noopener...) || fallback pattern detected')
} else {
  ok('source: no open+noopener || fallback')
}

if (!/web\.whatsapp\.com/.test(service)) fail('source: desktop must use web.whatsapp.com')
else ok('source: web.whatsapp.com present')

if (!/wa\.me/.test(service)) fail('source: mobile must use wa.me')
else ok('source: wa.me present')

if (!/oferecerAlternativaWhatsAppBloqueado/.test(service)) {
  fail('source: blocked-popup alternative helper missing')
} else {
  ok('source: blocked-popup alternative present')
}

if (!/isMobileDevice/.test(plataforma) && !/isMobileDevice/.test(service)) {
  fail('source: mobile detection helper missing')
} else {
  ok('source: mobile detection present')
}

// PWA note: opening behavior must not depend on display-mode; helper is UA-based
note('PWA standalone: gate validates UA/mobile split + no current-tab fallback; real device/PWA still manual')

// 3) Bundle checks (when dist present)
console.log('=== 3) Bundle guards ===')
if (skipBundle) {
  note('bundle checks skipped (--skip-bundle)')
} else if (!fs.existsSync(distDir)) {
  fail(`dist not found at ${distDir} (build first, or pass --skip-bundle)`)
} else {
  const waBundle = findFirst('whatsapp.service-')
  const indexBundle = findFirst('index-')
  if (!waBundle) fail('dist: whatsapp.service-*.js missing')
  if (!indexBundle) fail('dist: index-*.js missing')

  if (waBundle) {
    const wa = read(waBundle)
    if (!/about:blank/.test(wa)) fail('bundle: about:blank missing in whatsapp chunk')
    else ok('bundle: about:blank present')

    if (/window\.location\.href\s*=/.test(wa) && !/about:blank/.test(wa)) {
      fail('bundle: suspicious window.location.href without about:blank flow')
    }
    // Current-tab fallback marker often minifies; catch classic || after open
    if (/open\([^)]{0,40}noopener[^)]{0,40}\)\s*\|\|/.test(wa)) {
      fail('bundle: open+noopener || fallback detected')
    } else {
      ok('bundle: no open+noopener || fallback')
    }
    if (!/web\.whatsapp\.com/.test(wa)) fail('bundle: web.whatsapp.com missing')
    else ok('bundle: web.whatsapp.com present')
    if (!/wa\.me/.test(wa)) fail('bundle: wa.me missing')
    else ok('bundle: wa.me present')
  }

  if (indexBundle) {
    const idx = read(indexBundle)
    const urls = [...idx.matchAll(/https:\/\/([a-z0-9]+)\.supabase\.co/g)].map((m) => m[1])
    const unique = [...new Set(urls)]
    console.log(`NOTE  supabase hosts in index chunk: ${unique.join(', ') || '(none)'}`)
    if (expectedRef) {
      if (!unique.includes(expectedRef)) fail(`bundle: expected supabase ref ${expectedRef} not found`)
      else ok(`bundle: supabase ref ${expectedRef} present`)
      const others = unique.filter((r) => r !== expectedRef)
      if (others.length) fail(`bundle: unexpected supabase refs: ${others.join(', ')}`)
      else ok('bundle: no unexpected supabase refs in index runtime chunk')
    } else {
      note('pass --supabase-ref <project-ref> to enforce environment project')
    }
  }
}

console.log('=== summary ===')
if (failures.length) {
  console.error(`GATE FAILED — ${failures.length} issue(s)`)
  process.exit(1)
}
console.log('GATE PASSED')
process.exit(0)
