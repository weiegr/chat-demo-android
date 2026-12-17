// node checks/liquidGlass.mjs [path/to/abyss.apk]  (requires Chrome and playwright-core)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { unzipSync } from 'fflate'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const files = unzipSync(readFileSync(process.argv[2] ?? 'dist-apk/abyss.apk'))
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const cases = [
  ['preference off', { off: true }, null, 0, 0],
  ['Android 10', { sdk: 29 }, 'device', 0, 0],
  ['WebView 104', { wv: 104 }, 'device', 0, 0],
  ['recovery', { recovery: true }, 'recovery', 0, 0],
  ['unknown GPU', { gpu: 'WebKit WebGL' }, 'gpu', 1, 0],
  ['weak GPU', { gpu: 'Mali-G52' }, 'gpu', 1, 0],
  ['probe error', { fail: 'probe' }, 'gpu', 1, 0],
  ['no WebGL2', { fail: 'init' }, 'init', 1, 1],
  ['shader link error', { fail: 'shader' }, 'init', 1, 1],
  ['texture allocation', { fail: 'oom' }, 'draw', 1, 1],
  ['texture upload', { fail: 'upload' }, 'draw', 1, 1],
  ['draw error', { fail: 'draw' }, 'draw', 1, 1],
  ['context loss', { fail: 'context' }, 'context', 1, 1],
  ['background and resume', { resume: true }, null, 1, 2],
]
const types = {
  js: 'text/javascript',
  html: 'text/html',
  css: 'text/css',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
}

async function check([label, config, reason, probes, contexts]) {
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    userAgent:
      'Mozilla/5.0 (Linux; Android 12; wv) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('crash', () => errors.push('crash'))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice(1) || 'index.html'
    const data = files['assets/web/' + path]
    if (url.hostname !== 'test.local' || !data) return route.abort()
    return route.fulfill({
      body: Buffer.from(data),
      contentType: types[path.split('.').pop()] ?? 'application/octet-stream',
    })
  })
  await page.addInitScript((o) => {
    const stats = (window.stats = { probes: 0, contexts: 0, draws: 0, logs: [] })
    window.AndroidHost = {
      getAndroidSdkInt: () => o.sdk ?? 31,
      getWebViewMajorVersion: () => o.wv ?? 120,
      getWebViewPackageName: () => 'com.google.android.webview',
      isGlassRecoveryMode: () => !!o.recovery,
      appendDiagnosticDetails: (event, code, ms, fields) =>
        stats.logs.push({ event, ...JSON.parse(fields) }),
    }
    Object.defineProperty(navigator, 'deviceMemory', { value: 8 })
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 })
    localStorage.setItem('chat-demo:api-key', 'sk-' + 'x'.repeat(32))
    if (o.off) localStorage.setItem('chat-demo:liquid-glass-enabled', 'false')
    const orig = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl') {
        stats.probes++
        if (o.fail === 'probe') throw new Error('probe')
      }
      if (type === 'webgl2') {
        stats.contexts++
        if (o.fail === 'init') return null
      }
      const gl = orig.call(this, type, ...args)
      if (gl && type === 'webgl') {
        const get = gl.getParameter.bind(gl)
        gl.getParameter = (k) =>
          k === 37446 || k === gl.RENDERER
            ? (o.gpu ?? 'ANGLE (Qualcomm, Adreno (TM) 730, driver details)')
            : get(k)
      }
      if (gl && type === 'webgl2') {
        window.gl = gl
        const draw = gl.drawArrays.bind(gl)
        gl.drawArrays = (...a) => {
          if (o.fail === 'draw') throw new Error('draw')
          stats.draws++
          return draw(...a)
        }
        if (o.fail === 'shader') gl.getProgramParameter = () => false
        if (o.fail === 'oom') gl.getError = () => gl.OUT_OF_MEMORY
        if (o.fail === 'upload')
          gl.texImage2D = () => {
            throw new DOMException('upload')
          }
      }
      return gl
    }
    window.hidePage = (hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
  }, config)
  await page.goto('https://test.local/')
  const toggle = page.getByRole('button', { name: '深度思考' }).first()
  await toggle.waitFor()
  if (config.resume || config.fail === 'context') {
    await page.waitForFunction(
      () => stats.draws > 0 && document.querySelector('[data-glass-ready]')
    )
    if (config.resume) {
      await page.evaluate(() => hidePage(true))
      await page.waitForFunction(
        () => gl.isContextLost() && !document.querySelector('[data-glass-ready]')
      )
      await page.evaluate(() => hidePage(false))
      await page.waitForFunction(
        () =>
          stats.contexts === 2 &&
          !gl.isContextLost() &&
          document.querySelector('[data-glass-ready]')
      )
    } else {
      await page.evaluate(() => gl.getExtension('WEBGL_lose_context').loseContext())
    }
  }
  if (reason) {
    await page.waitForFunction(
      () =>
        stats.logs.some((e) => e.event === 'glass_fallback') &&
        !document.querySelector('[data-glass-ready]')
    )
    await page.evaluate(() => {
      hidePage(true)
      hidePage(false)
    })
  }
  const before = await toggle.getAttribute('aria-pressed')
  await toggle.tap()
  assert.notEqual(await toggle.getAttribute('aria-pressed'), before, label)
  const s = await page.evaluate(() => ({
    ...stats,
    ready: document.querySelectorAll('[data-glass-ready]').length,
  }))
  assert.equal(s.probes, probes, label)
  assert.equal(s.contexts, contexts, label)
  assert.equal(s.ready > 0, !!config.resume, label)
  assert.deepEqual(
    s.logs.filter((e) => e.event === 'glass_fallback').map((e) => e.glass),
    reason ? [reason] : [],
    label
  )
  const start = s.logs.find((e) => e.event === 'glass_start')
  assert.equal(start.enabled, config.off ? 0 : 1)
  if (contexts) assert.equal(start.gpu, 'adreno-730')
  if (config.resume || config.recovery) {
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    await button('打开边栏').tap()
    await button('设置').tap()
    await button('液态玻璃').tap()
    const pref = page.getByRole('switch', { name: '液态玻璃' }).last()
    await pref.waitFor()
    assert.equal(await pref.getAttribute('aria-checked'), 'true')
    if (config.recovery) {
      await page
        .getByText(/检测到渲染异常/)
        .first()
        .waitFor()
      assert.equal(await page.evaluate(() => stats.probes), 0)
    } else {
      await pref.tap()
      await page.waitForFunction(
        () => gl.isContextLost() && !document.querySelector('[data-glass-ready]')
      )
      await page.waitForFunction(() =>
        stats.logs.some((e) => e.event === 'glass_preference' && !e.enabled)
      )
      await page.reload()
      await toggle.waitFor()
      assert.equal(await page.evaluate(() => stats.probes), 0)
      assert.equal(
        await page.evaluate(() => stats.logs.find((e) => e.event === 'glass_start').enabled),
        0
      )
    }
  }
  assert.deepEqual(errors, [], label)
  await page.close()
  console.log('PASS', label)
}
try {
  for (const test of cases) await check(test)
} finally {
  await browser.close()
}
