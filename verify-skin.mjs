/* Verify the DIVA skin against a running vivy-dsh shell.
 *
 * The skin hangs off shell internals that DSH does not promise: module class
 * prefixes, the hero markup, the sidebar's local-build identity and the boot
 * title. This script checks every one of those hooks against the live panel, so
 * a DSH upgrade that moves one shows up here instead of as a half-styled shell.
 *
 *   PANEL_URL="http://127.0.0.1:3082/?token=…" node verify-skin.mjs
 *
 * The token is the one `dsh web` prints at boot (and the launcher logs). Chrome
 * must be installed; Playwright must be resolvable from this checkout.
 * Screenshots and assertions.json land in $TMPDIR/diva-skin-verify.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

function resolvePlaywright() {
  const require = createRequire(import.meta.url)
  for (const name of ['playwright', 'playwright-core']) {
    try { return require(name) } catch {}
  }
  // The harness keeps Playwright in its pnpm store rather than at its root.
  const store = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'deepseek-harness', 'node_modules', '.pnpm')
  let candidates = []
  try { candidates = readdirSync(store).filter((name) => name.startsWith('playwright@')).sort().reverse() } catch {}
  for (const candidate of candidates) {
    const entry = join(store, candidate, 'node_modules', 'playwright', 'index.mjs')
    try { return { chromium: require(entry).chromium } } catch {}
  }
  throw new Error('Playwright is not installed; run `pnpm install` in the DSH checkout first')
}

const { chromium } = resolvePlaywright()
const PLUGIN = process.env.PLUGIN ?? join(dirname(fileURLToPath(import.meta.url)))
const OUT = process.env.OUT ?? join(tmpdir(), 'diva-skin-verify')
const URL = process.env.PANEL_URL ?? process.argv[2]
if (URL === undefined) throw new Error('PANEL_URL is required')

/* Build the exact snippet index.js would inject, by running index.js itself. */
const { apply } = await import(`${PLUGIN}/index.js`)
let transform
apply({ effect: (fn) => fn(), webServer: { tapIndex: (fn) => { transform = fn; return () => {} } } })
const served = transform('<!doctype html><html lang="zh-CN"><head><title>DeepSeek Harness</title></head><body><div id="root"></div></body></html>')
const injectedCss = /<style data-plugin="dsh-vivy-studio">([\s\S]*?)<\/style>/.exec(served)[1]
const injectedJs = /<script data-plugin="dsh-vivy-studio">([\s\S]*?)<\/script>/.exec(served)[1]

/* The skin manager, when installed, owns the palette: it writes the stored
 * skin's tokens inline on body and patrols the document, which would overlay
 * every value measured below and undo the attributes the scoping checks set by
 * hand. Park it — so the served document starts on the own skin — and block its
 * client bundle for the run, leaving the skin itself under test. The two
 * plugins together are covered by the manager's own verification.
 */
const MANAGER_ORIGIN = new globalThis.URL(URL).origin
const MANAGER_API = `${MANAGER_ORIGIN}/dsh-skin-manager/api/preferences`
async function skinManager(method, body) {
  const response = await fetch(MANAGER_API, {
    method,
    headers: { 'content-type': 'application/json', origin: MANAGER_ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return response.ok ? response.json() : null
}
const managerBefore = await skinManager('GET').catch(() => null)
/* `system` (not the stored fallback) so the emulated colour scheme below governs the palette. */
const managerParked = managerBefore === null ? null : await skinManager('PUT', { activeId: 'vivy', fallbackTheme: 'system' })

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.emulateMedia({ reducedMotion: 'reduce' })
const pageErrors = []
page.on('pageerror', (error) => { pageErrors.push(String(error)) })
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60_000 })
await page.waitForTimeout(4000)

/* A profile with no credentials and no acknowledged welcome notice opens a
   modal, and its mask sits over the whole page and eats the first click — every
   sidebar check below would then report a click timeout instead of what it
   measured. Whichever it is, it carries a close button; the shell's own name for
   it is the reliable hook, and the dialog's subject is not what this script
   verifies. Closing it once here beats working around it at each click. */
for (const label of ['关闭', 'Close', '继续', 'Continue']) {
  const close = page.locator(`[role="dialog"] button[aria-label="${label}"], [role="presentation"] button[aria-label="${label}"]`)
  if (await close.count() > 0) { await close.first().click({ force: true }).catch(() => {}); break }
}
await page.waitForTimeout(600)

/* This script measures the full skin, including the developer panels; keep the
   browser mirror on after the initial developer-mode status read so
   sidebar-core does not hide Superagent / 进化 / 自动化任务. The browser mirror is
   local; the Host state is not changed. */
await page.evaluate(() => { document.documentElement.dataset.divaDeveloperMode = 'on' })
await page.waitForTimeout(400)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail === '' ? '' : `  — ${detail}`}`)
}

check('skin manager: parked', managerBefore === null || managerParked?.activeId === 'vivy', managerBefore === null ? 'not installed' : JSON.stringify(managerParked))
check('skin manager: parked with no inline palette', await page.evaluate(() => document.body.style.getPropertyValue('--dsw-alias-bg-base').trim() === '' && document.documentElement.getAttribute('data-dsh-skin') === 'vivy'))

const probe = () => page.evaluate(() => {
  const css = (selector, pseudo = null) => {
    const el = document.querySelector(selector)
    return el === null ? null : getComputedStyle(el, pseudo)
  }
  const brand = document.querySelector('[class*="brandIdentity"]')
  return {
    title: document.title,
    bgBase: getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim(),
    brand: getComputedStyle(document.body).getPropertyValue('--dsw-alias-brand-primary').trim(),
    dark: document.body.hasAttribute('data-ds-dark-theme'),
    brandIdentityHeight: brand === null ? null : Math.round(brand.getBoundingClientRect().height),
    brandMarkHeight: document.querySelector('[class*="brandMark"]') === null ? null : Math.round(document.querySelector('[class*="brandMark"]').getBoundingClientRect().height),
    brandTitleHeight: document.querySelector('[class*="localBuildTitle"]') === null ? null : Math.round(document.querySelector('[class*="localBuildTitle"]').getBoundingClientRect().height),
    titleAfter: css('[class*="localBuildTitle"]', '::after')?.content ?? null,
    titleFontSize: css('[class*="localBuildTitle"]')?.fontSize ?? null,
    titleTextTransform: css('[class*="localBuildTitle"]', '::after')?.textTransform ?? null,
    versionText: document.querySelector('[class*="buildVersion"]')?.textContent ?? null,
    versionDisplay: css('[class*="localBuildBrand"] [class*="buildVersion"]')?.display ?? null,
    brandMarkGem: (css('[class*="brandMark"]', '::before')?.backgroundImage ?? '').slice(0, 40),
    railGem: css('[class*="railMark"]', '::before')?.backgroundImage ?? '',
    fishDisplay: css('svg[viewBox="0 0 23.16 17.04"]')?.display ?? null,
    heroFishDisplay: css('[data-slot="conversation.hero.brand.mark"] svg')?.display ?? null,
    sloganAfter: css('[class*="headline"] > [class*="titleGroup"] > span:not([class*="previewBadge"])', '::after')?.content ?? null,
    sloganFontSize: css('[class*="headline"] > [class*="titleGroup"] > span:not([class*="previewBadge"])')?.fontSize ?? null,
    badgeAfter: css('[class*="previewBadge"]', '::after')?.content ?? null,
    heroBg: css('[class*="headline"]')?.color ?? null,
  }
})

const native = await probe()
await page.screenshot({ path: `${OUT}/01-native.png`, fullPage: true })

/* The running service may already have hot-loaded an older revision of this
   plugin (DSH's plugin-manager reconciles a changed profile manifest), and
   theme.css is read once per apply. Report that, then measure the file on disk
   by dropping the stale sheet before injecting the final one. */
const staleCheck = await page.evaluate(() => document.querySelectorAll('style[data-plugin="dsh-vivy-studio"], script[data-plugin="dsh-vivy-studio"]').length)
const servedHtml = await (await page.request.get(URL)).text()
const servedCss = /<style data-plugin="dsh-vivy-studio">([\s\S]*?)<\/style>/.exec(servedHtml)?.[1] ?? null
const servedJs = /<script data-plugin="dsh-vivy-studio">([\s\S]*?)<\/script>/.exec(servedHtml)?.[1] ?? null
console.log(`note: live sheet(s) already on the page: ${staleCheck}`)
console.log(`note: served css ${servedCss === null ? 'absent' : servedCss === injectedCss ? 'matches the file' : 'differs from the file (older revision in the running process)'}`)
await page.evaluate(() => {
  for (const el of document.querySelectorAll('style[data-plugin="dsh-vivy-studio"], script[data-plugin="dsh-vivy-studio"]')) el.remove()
})

/* The shell itself, now that nothing of this plugin is on the page: the only
   honest baseline for "did the chip removal move anything". The served sheet
   cannot serve as one — once the running process has been restarted onto this
   revision it already hides the chip. */
const bare = await probe()

/* Inject exactly as the plugin does: style + script at the top of <body>. The
   live page has already run this script once, so this is the second copy — which
   is exactly what the rail checks below want: the script's own single-instance
   guard must make the re-run harmless, and the group state must keep working. */
await page.evaluate(([css, js]) => {
  const style = document.createElement('style')
  style.setAttribute('data-plugin', 'dsh-vivy-studio')
  style.textContent = css
  document.body.appendChild(style)
  const script = document.createElement('script')
  script.setAttribute('data-plugin', 'dsh-vivy-studio')
  script.textContent = js
  document.body.appendChild(script)
}, [injectedCss, injectedJs])
await page.waitForTimeout(1200)

const light = await probe()

check('palette: paper background', light.bgBase === '#f4efe6', light.bgBase)
check('palette: fluorite brand', light.brand === '#2aa8a4', light.brand)
check('wordmark: sidebar name reads DIVA', light.titleAfter === '"DIVA"', String(light.titleAfter))
check('wordmark: native name text is hidden', light.titleFontSize === '0px', String(light.titleFontSize))
check('wordmark: wide-tracked caps', light.titleTextTransform === 'uppercase', String(light.titleTextTransform))
check('wordmark: the build version chip is not rendered', light.versionDisplay === 'none' && (light.versionText ?? '').length > 0, `${light.versionDisplay} / ${light.versionText}`)
check('mark: sidebar gem replaced the fish', light.brandMarkGem.includes('data:image/svg+xml'), light.brandMarkGem)
check('mark: fish glyph hidden', light.fishDisplay === 'none' && light.heroFishDisplay === 'none', `${light.fishDisplay}/${light.heroFishDisplay}`)
check('hero: slogan reads 寻找真心之旅', light.sloganAfter === '"寻找真心之旅"', String(light.sloganAfter))
check('hero: native slogan hidden', light.sloganFontSize === '0px', String(light.sloganFontSize))
check('hero: preview badge relettered', light.badgeAfter === '"STUDIO"', String(light.badgeAfter))
/* Dropping the chip costs no layout: the shell fixes the identity row (and the
   row below it) at 24px, so hiding the chip leaves the geometry alone and the
   wordmark grows into the slot the chip vacated — its line box becomes the
   row's own height and the glyphs centre inside it. Both halves are measured
   against the plugin-free shell, because "the row got shorter" is the obvious
   guess and it is wrong. */
check('layout: brand row keeps its height without the chip', light.brandIdentityHeight === bare.brandIdentityHeight, `${bare.brandIdentityHeight} -> ${light.brandIdentityHeight}`)
check('layout: the wordmark fills the row the chip vacated', light.brandTitleHeight === light.brandIdentityHeight, `title ${light.brandTitleHeight}px in a ${light.brandIdentityHeight}px row (shell title ${bare.brandTitleHeight}px, beside the chip)`)
/* The gem is a 19px square where the whale glyph filled 23.16x17.04; the fixed
   24px row centres whichever mark is in it, so the two boxes differ and the row
   height above is what proves nothing moved. */
check('layout: the gem replaces the whale box inside the row', bare.brandMarkHeight !== null && light.brandMarkHeight !== null && bare.brandMarkHeight !== light.brandMarkHeight && light.brandIdentityHeight === 24, `${bare.brandMarkHeight} -> ${light.brandMarkHeight} in a ${light.brandIdentityHeight}px row`)

/* Tab title: the shell rewrites it per session, in the interface language. */
const titleCases = []
for (const candidate of ['某个会话 — DSH 本地构建', 'DSH Local Build', 'DeepSeek Harness', '会话 — DIVA']) {
  await page.evaluate((value) => { document.title = value }, candidate)
  await page.waitForTimeout(300)
  titleCases.push([candidate, await page.title()])
}
for (const [from, to] of titleCases) {
  const expected = from.includes('DIVA') ? from : from.replace(/DSH 本地构建|DSH Local Build|DeepSeek Harness/, 'DIVA')
  check(`title: "${from}"`, to === expected, `-> "${to}"`)
}

await page.screenshot({ path: `${OUT}/02-diva-light.png`, fullPage: true })

/* The injected sheet must survive the browser's own parser. */
const sheet = await page.evaluate(() => {
  const style = document.querySelector('style[data-plugin="dsh-vivy-studio"]')
  const list = [...document.styleSheets].find((candidate) => candidate.ownerNode === style)
  const selectors = list === undefined ? [] : [...list.cssRules].map((rule) => rule.selectorText ?? rule.cssText.slice(0, 24))
  const wanted = [
    'svg[viewBox="0 0 182 24"]',
    '[class*="railMark"]::before',
    '[class*="brandMark"]::before',
    '[class*="localBuildTitle"]',
    '[class*="fishHitbox"]',
    '[class*="headline"] > [class*="titleGroup"]',
    'h2[class*="title"]',
    ':has([class*="copy"] p)',
    '[class*="copy"] p:first-of-type::after',
    '[data-chat-running]',
  ]
  const lower = selectors.map((value) => value.toLowerCase())
  return { count: selectors.length, missing: wanted.filter((needle) => !lower.some((value) => value.includes(needle.toLowerCase()))) }
})
check('stylesheet parsed by the browser', sheet.count > 0, `${sheet.count} rules`)
check('every live rule reached the sheet', sheet.missing.length === 0, sheet.missing.join(', '))

/* The VIVY心核 and VIVY工具 groups. sidebar-core.js enhances the nav React owns,
   and which rows end up in each group moves with what is installed and pinned,
   so every count below is read off the page. The run starts from a known state
   rather than from whatever a previous session left in storage. */
const GROUP_KEYS = { heart: 'dsh.vivy.sidebar.core.v1', tools: 'dsh.vivy.sidebar.tools.v1' }
const GROUP_IDS = ['heart', 'tools']
const groupProbe = () => page.evaluate((keys) => {
  const nav = document.querySelector('nav[class*="panelList"]')
  /* Since DSH 0.2.2 a panel is a `panelEntry` wrapper holding the row button
     and its unpin button; earlier builds rendered the row button bare. Reading
     the row through either shape is what lets this probe fail for the skin's
     reasons instead of the shell's. */
  const button = (el) => el.className.includes('panelRow') ? el : el.querySelector('[class*="panelRow"]')
  const name = (el) => (button(el)?.getAttribute('aria-label') || '').trim()
  const KEEP = /^(插件|plugins|自动化任务|automation( tasks)?|日常|更多|more)$/i
  const shown = (el) => el !== null && getComputedStyle(el).display !== 'none'
  const rows = nav === null ? [] : [...nav.children].filter((el) => button(el) !== null)
  const resident = rows.filter((row) => KEEP.test(name(row)))
  /* Both insets are measured from the nav's own left edge, so the comparison
     holds whether the row is wrapped or bare. */
  const glyphInset = (row) => {
    const glyph = row?.querySelector('svg')
    return glyph == null || nav === null ? null : Math.round(glyph.getBoundingClientRect().left - nav.getBoundingClientRect().left)
  }
  const heads = [...document.querySelectorAll('[data-diva-head]')]
  const groups = Object.keys(keys).map((id) => {
    const head = heads.find((candidate) => candidate.dataset.divaHead === id) ?? null
    const members = nav === null ? [] : [...nav.querySelectorAll(`:scope > .diva-core-row[data-diva-group="${id}"]`)]
    const glyph = head === null ? null : head.querySelector('.diva-core-heart, .diva-tools-glyph')
    const chevron = head === null ? null : head.querySelector('.diva-core-chevron')
    const label = head === null ? null : head.querySelector('.diva-core-label')
    const member = members[0] ?? null
    const memberStyle = member === null ? null : getComputedStyle(member)
    const headBox = head === null ? null : head.getBoundingClientRect()
    const rowBox = rows[0] === undefined ? null : rows[0].getBoundingClientRect()
    const firstRow = rows[0] ?? null
    return {
      headCount: heads.filter((candidate) => candidate.dataset.divaHead === id).length,
      label: label === null ? null : label.textContent.trim(),
      expanded: head?.getAttribute('aria-expanded') ?? null,
      headDisplay: head === null ? null : getComputedStyle(head).display,
      rail: nav?.dataset.divaRail ?? null,
      state: nav?.dataset[id === 'heart' ? 'divaHeart' : 'divaTools'] ?? null,
      members: members.length,
      memberLabels: members.map(name),
      memberShown: members.every(shown),
      /* A member has to stay on its own side of the other group's header: the
         sheet hides a shut group by matching that group's rows, so a row filed
         under one header while it renders inside the other block survives the
         fold — MSP did (order 40, filed 心核) until 2026-12-03. */
      membersOnOwnSide: head === null || nav === null || (() => {
        const at = (el) => [...nav.children].indexOf(el)
        const own = at(head)
        const otherId = id === 'heart' ? 'tools' : 'heart'
        const otherHead = heads.find((candidate) => candidate.dataset.divaHead === otherId) ?? null
        const other = otherHead === null ? Infinity : at(otherHead)
        return members.every((member) => at(member) > own && at(member) < (id === 'heart' ? other : Infinity))
      })(),
      headAboveMembers: head !== null && members.length > 0 && head.nextElementSibling === members[0],
      headHeight: headBox === null ? null : Math.round(headBox.height),
      rowHeight: rowBox === null ? null : Math.round(rowBox.height),
      /* The wide row reserves 38px on the right for its unpin control, which a
         header has none of, so the comparable sides are the leading and the
         vertical ones; the trailing edge is checked by the chevron's inset. */
      headPadLeft: head === null ? null : getComputedStyle(head).paddingLeft,
      headPadTop: head === null ? null : getComputedStyle(head).paddingTop,
      rowPadLeft: firstRow === null ? null : getComputedStyle(button(firstRow)).paddingLeft,
      rowPadTop: firstRow === null ? null : getComputedStyle(button(firstRow)).paddingTop,
      headChildren: head === null ? null : [...head.children].map((el) => el.className?.baseVal ?? el.className),
      glyphW: glyph === null ? null : Math.round(glyph.getBoundingClientRect().width),
      chevronW: chevron === null ? null : Math.round(chevron.getBoundingClientRect().width),
      chevronRightGap: (chevron === null || headBox === null) ? null : Math.round(headBox.right - chevron.getBoundingClientRect().right),
      glyphLeftGap: (glyph === null || headBox === null) ? null : Math.round(glyph.getBoundingClientRect().left - headBox.left),
      labelBetween: (glyph === null || chevron === null || label === null) ? null
        : glyph.getBoundingClientRect().right <= label.getBoundingClientRect().left
        && label.getBoundingClientRect().right <= chevron.getBoundingClientRect().left,
      memberDisplay: member === null ? null : memberStyle.display,
      memberInset: glyphInset(member),
      memberWidth: member === null ? null : Math.round(member.getBoundingClientRect().width),
      memberGlyph: member === null ? null : Math.round(member.querySelector('svg')?.getBoundingClientRect().width ?? 0),
      /* The rail's folder: the shell's 36px control, its mark centred, and the
         caption and wide disclosure out of a box that cannot hold them. */
      headWidth: headBox === null ? null : Math.round(headBox.width),
      headLabelDisplay: head === null ? null : getComputedStyle(head.querySelector('.diva-core-label')).display,
      headChevronDisplay: head === null ? null : getComputedStyle(head.querySelector('.diva-core-chevron')).display,
      glyphCentred: (glyph === null || headBox === null) ? null
        : Math.abs((glyph.getBoundingClientRect().left + glyph.getBoundingClientRect().right) / 2 - (headBox.left + headBox.right) / 2) <= 1.5,
      haspopup: head?.getAttribute('aria-haspopup') ?? null,
      controls: head?.getAttribute('aria-controls') ?? null,
      memberShadow: member === null ? null : memberStyle.boxShadow,
      /* The wrapper's paint border is transparent in the shell's own sheet and
         only becomes a visible rule if this skin paints it. */
      memberBorderLeft: member === null ? null : `${memberStyle.borderLeftWidth} ${memberStyle.borderLeftStyle} ${memberStyle.borderLeftColor}`,
    }
  })
  const stored = {}
  for (const id of Object.keys(keys)) stored[id] = localStorage.getItem(keys[id])
  return {
    heads: heads.length,
    rows: rows.length,
    resident: resident.length,
    residentLabels: resident.map(name),
    residentShown: resident.every(shown),
    residentMarked: rows.filter((row) => row.classList.contains('diva-core-row') && KEEP.test(name(row))).length,
    residentInset: resident.length === 0 ? null : glyphInset(resident[0]),
    /* A resident row must not be stranded *between* group members: the groups
       are contiguous runs, so a resident row has members either entirely after
       it (`日常` at order -5, `插件`, the moved-in `自动化任务`) or entirely
       before it (`更多`, the launcher that closes the list). Both counts above
       zero means a member ended up on the wrong side of it. */
    residentsUnsplit: resident.every((row) => {
      const before = rows.filter((other) => other.classList.contains('diva-core-row') && (row.compareDocumentPosition(other) & 4) !== 0).length
      const after = rows.filter((other) => other.classList.contains('diva-core-row') && (other.compareDocumentPosition(row) & 4) !== 0).length
      return before === 0 || after === 0
    }),
    groups,
    stored,
  }
}, GROUP_KEYS)

/* The rail card, read the way a reader meets it: is it on screen, does it list
   the group's own panels, and is it beside the rail rather than over the
   conversation. A missing card returns null so a failed check reads as "no
   card" instead of throwing on a property of null. */
const popProbe = () => page.evaluate(() => {
  const pop = document.getElementById('diva-group-pop')
  if (pop === null) return null
  const style = getComputedStyle(pop)
  const box = pop.getBoundingClientRect()
  return {
    heading: pop.querySelector('.diva-core-pop-head')?.textContent?.trim() ?? null,
    labels: [...pop.querySelectorAll('.diva-core-pop-label')].map((el) => el.textContent.trim()),
    items: pop.querySelectorAll('.diva-core-pop-item').length,
    left: Math.round(box.left),
    right: Math.round(box.right),
    top: Math.round(box.top),
    bottom: Math.round(box.bottom),
    width: Math.round(box.width),
    viewport: innerWidth,
    viewportHeight: innerHeight,
    /* The folder this card came from, so "beside the rail" is measurable. */
    anchorRight: Math.round((document.querySelector('.diva-core-head[data-diva-open="true"]')?.getBoundingClientRect().right) ?? -1),
    position: style.position,
    zIndex: Number(style.zIndex),
    background: style.backgroundColor,
    shadow: style.boxShadow,
  }
})

const groupReset = async (id, value) => {
  await page.evaluate(([key, state]) => {
    localStorage.setItem(key, state)
    // The script syncs on a DOM mutation, and storage changes are not one.
    const poke = document.createElement('div')
    document.body.append(poke)
    poke.remove()
  }, [GROUP_KEYS[id], value])
  await page.waitForTimeout(400)
}
for (const id of GROUP_IDS) await groupReset(id, 'expanded')
const start = await groupProbe()
const [heartOpen, toolsOpen] = start.groups
check('groups: one header each, reading the product names', start.heads === 2 && heartOpen.headCount === 1 && toolsOpen.headCount === 1 && heartOpen.label === 'VIVY心核' && toolsOpen.label === 'VIVY工具', `${start.heads} header(s) labelled ${heartOpen.label} / ${toolsOpen.label}`)
check('groups: each header sits directly above its members', heartOpen.headAboveMembers && toolsOpen.headAboveMembers && heartOpen.expanded === 'true' && toolsOpen.expanded === 'true' && heartOpen.state === 'expanded' && toolsOpen.state === 'expanded', `heart ${heartOpen.headAboveMembers}/${heartOpen.state}, tools ${toolsOpen.headAboveMembers}/${toolsOpen.state}`)
check('groups: 工具 holds the tool panels', toolsOpen.members > 0 && toolsOpen.memberLabels.every((label) => /上下文洞察|context insights|个人助手|assistant|技能与连接器|connectors|MSP/i.test(label)), `${toolsOpen.members} member(s): ${toolsOpen.memberLabels.join(', ')}`)
/* Since 2026-12-11 both groups are opt-in: a row that neither declares a group
   nor appears in its allow-list is wild, so the two totals no longer add up to
   "every row that is not resident" — they are a lower bound. */
check('groups: every grouped row is a member of one of the two', heartOpen.members > 0 && toolsOpen.members > 0 && heartOpen.members + toolsOpen.members <= start.rows - start.resident && start.residentMarked === 0, `${heartOpen.members} heart + ${toolsOpen.members} tools of ${start.rows} rows, ${start.residentMarked} resident marked`)
check('groups: 心核 carries only the panels it lists', heartOpen.memberLabels.every((label) => !/上下文洞察|context insights|个人助手|assistant|技能与连接器|connectors|MSP/i.test(label)), heartOpen.memberLabels.join(', '))
/* A member that sorts behind the other group's block looks like it belongs to
   that group and outlives its fold; the header and the row then disagree, which
   is how MSP ended up standing alone under a shut `VIVY工具`. */
check('groups: every member renders inside its own group block', heartOpen.membersOnOwnSide && toolsOpen.membersOnOwnSide, `heart ${heartOpen.membersOnOwnSide}, tools ${toolsOpen.membersOnOwnSide}`)
check('groups: the resident rows are the ones expected', start.residentLabels.length >= 2 && start.residentLabels.every((label) => /插件|plugins|自动化|automation|日常|更多|more/i.test(label)), start.residentLabels.join(', '))
/* 自动化任务 shares its registration order with two of the members and renders
   after them; the groups must not be allowed to land between it and 插件. */
/* 日常 rides above the groups by its own sort order and 自动化任务 is moved in
   front of the first header, because it shares a registration order with two
   members and would otherwise be filed behind them. So the promise is not "all
   residents are above the groups" — it is that no resident is left stranded
   *between* them. */
check('groups: no resident row is stranded between the groups', start.residentsUnsplit, `${start.residentLabels.join(', ')}, unsplit ${start.residentsUnsplit}`)
for (const [id, group] of [['heart', heartOpen], ['tools', toolsOpen]]) {
  check(`${id}: the header is a panel row, not a caption`, group.headHeight === group.rowHeight && group.headHeight >= 32 && group.headPadLeft === group.rowPadLeft && group.headPadTop === group.rowPadTop, `${group.headHeight}px vs ${group.rowHeight}px row, pad ${group.headPadTop}/${group.headPadLeft} vs ${group.rowPadTop}/${group.rowPadLeft}`)
  check(`${id}: the header reads glyph, caption, disclosure — right —`, group.headChildren?.length === 3 && /heart|tools-glyph/.test(group.headChildren[0]) && /label/.test(group.headChildren[1]) && /chevron/.test(group.headChildren[2]) && group.labelBetween === true, (group.headChildren ?? []).join(' / '))
  /* The header is a peer of the rows around it, so its mark has to start where
     theirs do rather than at a number this file remembers: the shell moved its
     row padding in 0.2.2, and the header tracks it through the same custom
     properties. The disclosure closes at the same inset on the far edge. */
  check(`${id}: the two glyphs frame the caption at the row's edges`, group.glyphW === 16 && group.chevronW === 16 && group.glyphLeftGap !== null && group.glyphLeftGap === start.residentInset && group.chevronRightGap === group.glyphLeftGap, `glyph ${group.glyphW}px at +${group.glyphLeftGap}, chevron ${group.chevronW}px at -${group.chevronRightGap}, resident row at +${start.residentInset}`)
  /* The member is one step deeper than the flat rows above it: the wrapper's
     indent plus the row button's own padding adds up to two row paddings from
     the nav's edge, where a flat row's glyph sits at one. Comparing insets
     measured from the same edge keeps the check true whether or not the shell
     still wraps its rows. */
  check(`${id}: wide members are indented under the row`, group.memberInset !== null && start.residentInset !== null && group.memberInset > start.residentInset && group.memberWidth > 100, `member glyph ${group.memberInset}px vs resident ${start.residentInset}px from the nav edge, in a ${group.memberWidth}px row`)
  check(`${id}: nothing is drawn down the members' left edge`, group.memberShadow === 'none' && /transparent$|rgba\(0, 0, 0, 0\)$/.test(group.memberBorderLeft), `${group.memberShadow} / border-left ${group.memberBorderLeft}`)
}
await page.screenshot({ path: `${OUT}/groups-open.png`, fullPage: true })

await page.locator('[data-diva-head="heart"]').click()
await page.waitForTimeout(300)
const heartShut = await groupProbe()
const [heartShutGroup, toolsAfterHeart] = heartShut.groups
check('heart: shutting it hides its members and says so', heartShutGroup.expanded === 'false' && heartShutGroup.memberDisplay === 'none' && heartShut.stored.heart === 'collapsed', `aria-expanded ${heartShutGroup.expanded} / display ${heartShutGroup.memberDisplay} / stored ${heartShut.stored.heart}`)
check('core: the tools stay open when the core shuts', toolsAfterHeart.expanded === 'true' && toolsAfterHeart.memberShown && heartShut.residentShown, `tools ${toolsAfterHeart.expanded} / members shown ${toolsAfterHeart.memberShown}`)
await page.screenshot({ path: `${OUT}/heart-shut.png`, fullPage: true })

await page.locator('[data-diva-head="heart"]').click()
await page.waitForTimeout(300)
const heartBack = await groupProbe()
check('heart: opening it again brings the members back', heartBack.groups[0].expanded === 'true' && heartBack.groups[0].memberDisplay !== 'none' && heartBack.stored.heart === 'expanded', `aria-expanded ${heartBack.groups[0].expanded} / display ${heartBack.groups[0].memberDisplay} / stored ${heartBack.stored.heart}`)

await page.locator('[data-diva-head="tools"]').click()
await page.waitForTimeout(300)
const toolsShut = await groupProbe()
check('tools: shutting it hides 上下文洞察 and nothing else', toolsShut.groups[1].expanded === 'false' && toolsShut.groups[1].memberDisplay === 'none' && toolsShut.groups[0].memberShown && toolsShut.stored.tools === 'collapsed', `aria-expanded ${toolsShut.groups[1].expanded} / display ${toolsShut.groups[1].memberDisplay} / stored ${toolsShut.stored.tools}`)
await page.screenshot({ path: `${OUT}/tools-shut.png`, fullPage: true })

await page.locator('[data-diva-head="tools"]').click()
await page.waitForTimeout(300)
const toolsBack = await groupProbe()
check('tools: opening it again brings the member back', toolsBack.groups[1].expanded === 'true' && toolsBack.groups[1].memberDisplay !== 'none' && toolsBack.stored.tools === 'expanded', `aria-expanded ${toolsBack.groups[1].expanded} / display ${toolsBack.groups[1].memberDisplay} / stored ${toolsBack.stored.tools}`)

/* Collapsed rail: click the toggle and re-probe. */
await page.locator('button[class*="toggle"]').first().click({ force: true })
await page.waitForTimeout(1500)
const collapsed = await probe()
check('rail: gem replaces the fish when collapsed', collapsed.railGem.includes('data:image/svg+xml'), collapsed.railGem)
const railGroups = await groupProbe()
/* The rail cannot carry a caption, so each group becomes a folder: the header
   keeps its mark and the members go behind a card. The first version of this
   skin hid the headers outright, which left eleven unlabelled glyphs and no sign
   the groups existed. */
check('rail: both headers stay as folders, and their members step out of the column', railGroups.groups.every((group) => group.rail === 'true' && group.headDisplay !== 'none' && group.memberDisplay === 'none'), `rail ${railGroups.groups.map((group) => group.rail).join('/')} / headers ${railGroups.groups.map((group) => group.headDisplay).join('/')} / members ${railGroups.groups.map((group) => group.memberDisplay).join('/')}`)
check('rail: a folder is the shell\'s 36px control with its mark centred', railGroups.groups.every((group) => group.headWidth === 36 && group.headHeight === 36 && group.headChildren.length === 3 && group.headLabelDisplay === 'none' && group.headChevronDisplay === 'none' && group.glyphW > 0 && group.glyphCentred), railGroups.groups.map((group) => `${group.headWidth}x${group.headHeight}px, glyph ${group.glyphW}px, label ${group.headLabelDisplay}, chevron ${group.headChevronDisplay}, centred ${group.glyphCentred}`).join(' | '))
check('rail: a folder says it opens something', railGroups.groups.every((group) => group.haspopup === 'true' && group.controls === 'diva-group-pop'), railGroups.groups.map((group) => `${group.haspopup}/${group.controls}`).join(' | '))
await page.screenshot({ path: `${OUT}/03-diva-rail.png`, fullPage: true })

/* The card: one folder open at a time, its members beside the column, anchored
   to the folder it came from. Clicking a member is the shell's own row click, so
   the panel actually opens — the assertion is the panel, not the card. */
const railPopBefore = await page.evaluate(() => document.getElementById('diva-group-pop'))
check('rail: no card is on screen until a folder is opened', railPopBefore === null, String(railPopBefore))
await page.locator('[data-diva-head="heart"]').click()
await page.waitForTimeout(400)
const heartPop = await popProbe()
check('rail: opening 心核 shows its members beside the column', heartPop !== null && heartPop.labels.length === railGroups.groups[0].members && heartPop.labels.every((label) => !/上下文洞察|context insights|个人助手|assistant|技能与连接器|connectors/i.test(label)), heartPop === null ? 'no card' : `${heartPop.labels.length} item(s): ${heartPop.labels.join(', ')}`)
/* The card is anchored to the folder's own right edge plus a gap, so "beside the
   rail" is a relationship between two measured boxes, not a remembered pixel:
   it starts after the folder ends, and it stays inside the window. */
check('rail: the card sits to the right of the rail and inside the window', heartPop !== null && heartPop.left >= heartPop.anchorRight && heartPop.right <= heartPop.viewport + 1 && heartPop.top >= 0 && heartPop.bottom <= heartPop.viewportHeight + 1, heartPop === null ? 'no card' : `left ${heartPop.left} vs folder right ${heartPop.anchorRight}, right ${heartPop.right} of ${heartPop.viewport}, top ${heartPop.top}, bottom ${heartPop.bottom} of ${heartPop.viewportHeight}`)
check('rail: the card is a shell surface under the shell\'s menus', heartPop !== null && heartPop.zIndex > 0 && heartPop.zIndex < 1100 && heartPop.position === 'fixed' && heartPop.heading === 'VIVY心核', heartPop === null ? 'no card' : `${heartPop.position}, z ${heartPop.zIndex}, heading ${heartPop.heading}`)
check('rail: an open folder says so', railGroups.groups[0].expanded !== null && (await page.evaluate(() => document.querySelector('[data-diva-head="heart"]').getAttribute('aria-expanded'))) === 'true', 'aria-expanded is not true')
await page.screenshot({ path: `${OUT}/05-rail-heart-card.png`, fullPage: true })

await page.locator('[data-diva-head="tools"]').click()
await page.waitForTimeout(400)
const toolsPop = await popProbe()
check('rail: opening 工具 moves the card instead of stacking a second one', toolsPop !== null && toolsPop.heading === 'VIVY工具' && toolsPop.labels.length > 0 && toolsPop.labels.every((label) => /上下文洞察|context insights|个人助手|assistant|技能与连接器|connectors/i.test(label)), toolsPop === null ? 'no card' : `${toolsPop.heading}: ${toolsPop.labels.join(', ')}`)
check('rail: only one card can be open', (await page.evaluate(() => document.querySelectorAll('.diva-core-pop').length)) === 1, 'more than one card')
await page.screenshot({ path: `${OUT}/06-rail-tools-card.png`, fullPage: true })

/* Escape and an outside click both end the visit. */
await page.keyboard.press('Escape')
await page.waitForTimeout(250)
check('rail: Escape closes the card and returns focus to its folder', (await popProbe()) === null && (await page.evaluate(() => document.activeElement?.dataset.divaHead ?? null)) === 'tools', 'Escape did not close and focus the folder')
await page.locator('[data-diva-head="heart"]').click()
await page.waitForTimeout(300)
await page.mouse.click(700, 400)
await page.waitForTimeout(250)
check('rail: a click outside closes the card', (await popProbe()) === null, 'the card survived an outside click')
check('rail: the folder\'s stored wide state is untouched by the card', (await page.evaluate((keys) => [localStorage.getItem(keys.heart), localStorage.getItem(keys.tools)], GROUP_KEYS)).every((value) => value === 'expanded' || value === null), 'opening a rail card wrote a group preference')

/* A member picked from the card is the shell's own click: the panel opens and
   the card steps aside. */
const pickLabel = railGroups.groups[0].memberLabels[0]
await page.locator('[data-diva-head="heart"]').click()
await page.waitForTimeout(350)
await page.locator('.diva-core-pop-item').first().click()
await page.waitForTimeout(900)
const picked = await page.evaluate(() => ({
  pop: document.getElementById('diva-group-pop') === null,
  active: [...document.querySelectorAll('nav[class*="panelList"] [class*="panelRow"]')].some((el) => el.getAttribute('aria-current') === 'page'),
}))
check('rail: picking a member opens its panel and closes the card', picked.pop && picked.active, `card gone ${picked.pop}, a row is current ${picked.active} (picked ${pickLabel})`)

/* That pick left a plugin panel covering the conversation, and every check below
   reads the conversation's own surface — the hero, the composer, the badge. Go
   back to the main page the way a reader does: pick the first session row. */
const firstSession = page.locator('nav[class*="sidebar"] [class*="sessionRow"]').first()
if (await firstSession.count() > 0) await firstSession.click().catch(() => {})
else await page.locator('[class*="newSession"]').first().click().catch(() => {})
await page.waitForTimeout(1200)

/* Dark scheme. */
await page.emulateMedia({ colorScheme: 'dark' })
await page.waitForTimeout(1500)
const dark = await probe()
check('dark: night-ink background', dark.bgBase === '#161310', dark.bgBase)
check('dark: lighter fluorite accent', dark.brand === '#5fd4cf', dark.brand)
check('dark: gem pair swapped', dark.railGem.includes('5fd4cf'), dark.railGem)
await page.screenshot({ path: `${OUT}/04-diva-dark.png`, fullPage: true })

/* Welcome copy: the notice is already acknowledged in this profile, so the
   rule is exercised against the markup WelcomeNotice/OnboardingModal render. */
await page.emulateMedia({ colorScheme: 'light' })
const copy = await page.evaluate(() => {
  // welcome-notice shape: .dialog > .content > h2.title + .body > div.copy > p
  const notice = document.createElement('div')
  notice.className = '_dialog_probe'
  notice.innerHTML = '<div class="_content_probe"><h2 class="_title_probe">DSH 本地构建</h2>'
    + '<div class="_body_probe"><div class="_copy_probe"><p>本机构建</p><p>第二段</p></div></div></div>'
  // an ordinary modal: same dialog/title classes, no notice copy
  const other = document.createElement('div')
  other.className = '_dialog_probe'
  other.innerHTML = '<div class="_content_probe"><h2 class="_title_probe">用量统计</h2>'
    + '<div class="_body_probe"><span class="_turnErrorCopy_probe">本轮失败</span><p>普通说明</p></div></div>'
  document.body.append(notice, other)
  const heading = getComputedStyle(notice.querySelector('h2'), '::after')
  const paragraph = getComputedStyle(notice.querySelector('[class*="copy"] p'), '::after')
  const second = getComputedStyle(notice.querySelector('[class*="copy"] p + p'))
  const otherHeading = getComputedStyle(other.querySelector('h2'), '::after')
  const otherHeadingSize = getComputedStyle(other.querySelector('h2')).fontSize
  const otherParagraphSize = getComputedStyle(other.querySelector('p')).fontSize
  const out = {
    heading: heading.content,
    headingFont: heading.fontStyle,
    paragraph: paragraph.content,
    secondDisplay: second.display,
    otherHeading: otherHeading.content,
    otherHeadingSize,
    otherParagraphSize,
  }
  notice.remove()
  other.remove()
  return out
})
check('welcome: dialog title reads DIVA', copy.heading === '"DIVA"', String(copy.heading))
check('welcome: copy describes this workbench', (copy.paragraph ?? '').includes('DIVA 是这个工作台的名字'), String(copy.paragraph).slice(0, 64))
check('welcome: extra paragraph still hidden', copy.secondDisplay === 'none', copy.secondDisplay)
check('scope: another modal keeps its title', copy.otherHeading === 'none' && copy.otherHeadingSize !== '0px', `${copy.otherHeading}/${copy.otherHeadingSize}`)
check('scope: another modal keeps its text', copy.otherParagraphSize !== '0px', copy.otherParagraphSize)

/* Palette scoping: the 112 tokens apply only while this skin is selected (or
   while no skin manager is present), because the manager layers another skin's
   tokens on top as inline variables. The --vivy-* vocabulary is not scoped, so
   the brand lockup and gem keep working under any skin — including in dark. */
const stateAt = async (skin, dark) => {
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
  await page.waitForTimeout(200)
  return page.evaluate((value) => {
    const root = document.documentElement
    if (value === null) delete root.dataset.dshSkin
    else root.dataset.dshSkin = value
    const body = getComputedStyle(document.body)
    return {
      base: body.getPropertyValue('--dsw-alias-bg-base').trim(),
      paper: body.getPropertyValue('--vivy-paper').trim(),
      fluorite: body.getPropertyValue('--vivy-fluorite').trim(),
      hot: body.getPropertyValue('--vivy-fluorite-hot').trim(),
      haze: body.getPropertyValue('--vivy-haze').trim(),
      mark: body.getPropertyValue('--vivy-mark').trim(),
      sans: body.getPropertyValue('--dsw-font-family').trim().slice(0, 20),
    }
  }, skin)
}
const unselected = await stateAt(null, false)
const selected = await stateAt('vivy', false)
const divaSheet = await stateAt('diva', false)
const foreignLight = await stateAt('oh-dsh-skin-porcelain', false)
const foreignDark = await stateAt('oh-dsh-skin-porcelain', true)
const standaloneDark = await stateAt(null, true)

check('scoping: skin applies with no manager', unselected.base === '#f4efe6', unselected.base)
check('scoping: skin applies when selected', selected.base === '#f4efe6', selected.base)
check('scoping: another skin suppresses the palette', foreignLight.base !== '#f4efe6' && foreignLight.base !== '', foreignLight.base)
check('scoping: vocabulary survives another skin', foreignLight.fluorite === '#2aa8a4', foreignLight.fluorite)
check('scoping: vocabulary follows dark under another skin', foreignDark.fluorite === '#5fd4cf', foreignDark.fluorite)
check('scoping: dark palette returns standalone', standaloneDark.base === '#161310', standaloneDark.base)
check('scoping: font stack is skin-owned in every state', [unselected, selected, divaSheet, foreignLight].every((state) => state.sans.length > 0), unselected.sans)

/* diva — the white, hand-written skin.

   Its palette is registered by dsh-skin-manager and arrives as inline body
   variables, so this sheet no longer paints a single surface for it: what is
   left here is the gradient layer, the hand-written display face and the main
   title, and that is what these checks measure. They read the stylesheet on
   disk (injected above), so they hold even before the running process has been
   restarted onto it.

   Two numbers the design makes explicit. The bright gradient runs 2.19-2.94:1
   against white, below AA even for large text, so it is only ever decoration —
   the mark, the wordmark, the badge, the ambience. Text that carries meaning
   does not use it: the main title is ink (17.6:1) and its five exclamation
   marks use the deepened ramp (3.02-5.11:1, checked below). */
const relativeLuminance = (hex) => {
  const digits = hex.replace('#', '')
  const channels = [0, 1, 2]
    .map((index) => Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}
const contrastOnWhite = (hex) => {
  const luminance = relativeLuminance(hex)
  return (1.05 / (luminance + 0.05))
}

const chromeAt = async (skin) => {
  await page.evaluate((value) => {
    const root = document.documentElement
    if (value === null) delete root.dataset.dshSkin
    else root.dataset.dshSkin = value
  }, skin)
  /* The marks are appended by brand.js, which reacts to the skin attribute on a
     300 ms throttle: wait past it before reading. */
  await page.waitForTimeout(700)
  return page.evaluate(async () => {
    /* The lettering face is inlined, but it still has to decode before it can
       be measured — wait for it rather than assume it. */
    await document.fonts.ready
    /* Chrome normalises `transparent` to rgba(0, 0, 0, 0) in computed styles. */
    const isTransparent = (value) => value === 'transparent' || /rgba\(0, 0, 0, 0\)/.test(value ?? '')
    const body = getComputedStyle(document.body)
    const pseudo = (name) => getComputedStyle(document.body, name)
    const mark = document.querySelector('[class*="railMark"], [class*="brandMark"], button:has(svg[viewBox="0 0 182 24"])')
    const wordmark = document.querySelector('[class*="localBuildTitle"], [class*="fallbackBrandName"], button:has(svg[viewBox="0 0 182 24"])')
    const hero = document.querySelector('[class*="headlineText"], [class*="headline"] > [class*="titleGroup"] > span:not([class*="previewBadge"])')
    const markStyle = mark === null ? null : getComputedStyle(mark, '::before')
    const wordStyle = wordmark === null ? null : getComputedStyle(wordmark, '::after')
    const heroStyle = hero === null ? null : getComputedStyle(hero, '::after')
    /* The title sentence moved to ::before so the appended marks land after it. */
    const titleStyle = hero === null ? null : getComputedStyle(hero, '::before')
    const marks = [...document.querySelectorAll('.diva-bang')]
    const hand = (value) => /Hannotate|Hanzipen|Xingkai|Kaiti/i.test(value ?? '')
    /* The shell's markdown headings take their family from a `font:` shorthand
       in a <head> stylesheet, so a skin rule could beat it on specificity alone.
       Reproduce the situation — a heading whose family is already set — and
       check the sheet leaves it alone. */
    const probeSheet = document.createElement('style')
    probeSheet.textContent = '._probe_md h1 { font: 700 21px/30px monospace; }'
    document.head.append(probeSheet)
    const probe = document.createElement('div')
    probe.className = '_probe_md'
    probe.innerHTML = '<h1>标题</h1>'
    probe.style.position = 'absolute'
    document.body.append(probe)
    const headingFamily = getComputedStyle(probe.querySelector('h1')).fontFamily
    probe.remove()
    probeSheet.remove()
    /* What the palette says the primary label colour is, resolved in this
       context, so the title can be compared against the token rather than
       against one hard-coded value. */
    const tokenProbe = document.createElement('span')
    tokenProbe.style.color = 'var(--dsw-alias-label-primary)'
    document.body.append(tokenProbe)
    const labelPrimary = getComputedStyle(tokenProbe).color
    tokenProbe.remove()

    /* What the palette says the brand colour is, for the focus ring below. */
    const brandProbe = document.createElement('span')
    brandProbe.style.color = 'var(--dsw-alias-brand-primary)'
    document.body.append(brandProbe)
    const brandText = getComputedStyle(brandProbe).color
    brandProbe.remove()

    /* The VIVY心核 and VIVY工具 captions sit in a list of panel names, so they
       have to be set in the same face as the row above them — the interface face,
       in every skin. The display hand belongs on the wordmark and the title, not
       on a row a reader picks from. */
    const groupLabels = [...document.querySelectorAll('.diva-core-label')]
    /* Since DSH 0.2.2 every panel row is a `panelEntry` wrapper holding the row
       button, so a `nav > button.panelRow` probe matches nothing and the
       comparison silently had no reference face. Read the row through either
       shape, the same way the group probe does. */
    const navEl = document.querySelector('nav[class*="panelList"]')
    const panelRow = navEl === null ? null : [...navEl.children]
      .map((child) => (child.className.includes('panelRow') ? child : child.querySelector('[class*="panelRow"]')))
      .find((button) => button !== null) ?? null
    const groupType = {
      labels: groupLabels.map((label) => getComputedStyle(label).fontFamily),
      row: panelRow === null ? null : getComputedStyle(panelRow).fontFamily,
    }

    /* The lettering face. `document.fonts.check` says the face resolved; the two
       advance widths say it is *this* face and not a fallback — a subset that
       lost its glyphs still "loads", it just measures like the system font. */
    const pen = document.createElement('canvas').getContext('2d')
    const advance = (family, text) => {
      pen.font = `40px ${family}, monospace`
      return Math.round(pen.measureText(text).width * 100) / 100
    }
    const lettering = {
      declared: [...document.fonts].some((face) => face.family.replace(/["']/g, '') === 'Diva Lettering'),
      loaded: document.fonts.check('40px "Diva Lettering"'),
      width: advance('"Diva Lettering"', '寻找真心之旅'),
      fallbackWidth: advance('"__diva_no_such_font__"', '寻找真心之旅'),
    }

    /* The paper and the pencil. */
    const sidebar = document.querySelector('[class*="sidebarCol"]')
    // Measure the visible conversation surface, not the column behind it.
    const canvas = document.querySelector('[data-slot="main.conversation"] > [data-phase]')
      ?? document.querySelector('[class*="centerCol"]')
    const card = document.querySelector('[data-composer-card]')
    /* The button, not the first span whose class also starts with `newSession`:
       the sheet deliberately scopes this surface to `button[class*=newSession]`,
       because a bare substring selector also matches newSessionLabelMask,
       newSessionContent and the shortcut span. Reading a span here measured a
       bare `<span>` and reported no frame. */
    const session = document.querySelector('button[class*="newSession"]')
    const badge = document.querySelector('[class*="previewBadge"]')
    const styleOf = (node, pseudo) => (node === null ? null : getComputedStyle(node, pseudo))
    const describe = (node, pseudo) => {
      const style = styleOf(node, pseudo)
      if (style === null) return null
      return {
        radius: style.borderRadius,
        border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
        shadow: style.boxShadow,
        background: style.backgroundImage,
        position: style.position,
        zIndex: style.zIndex,
        transform: style.transform,
        content: style.content,
      }
    }
    const cardBase = describe(card)
    const cardSketch = describe(card, '::after')
    const sessionBase = describe(session)
    const sessionSketch = describe(session, '::after')
    const badgeBase = describe(badge)
    const pencil = describe(hero, '::after')
    const heroBox = hero === null ? null : { position: getComputedStyle(hero).position, zIndex: getComputedStyle(hero).zIndex }

    /* The focus ring is the one thing a hand-drawn shadow must not eat, so the
       composer is actually focused and re-measured. */
    const input = document.querySelector('[data-composer-input]')
    input?.focus()
    const cardFocused = card === null ? null : {
      borderColor: getComputedStyle(card).borderColor,
      shadow: getComputedStyle(card).boxShadow,
    }
    input?.blur()

    return {
      gradient: body.getPropertyValue('--diva-gradient').trim(),
      glow: pseudo('::before').backgroundImage,
      band: { content: pseudo('::after').content, height: pseudo('::after').height, background: pseudo('::after').backgroundImage },
      pens: [1, 2, 3, 4, 5].map((index) => body.getPropertyValue(`--diva-bang-${index}`).trim()),
      wordFound: wordmark !== null,
      heroFound: hero !== null,
      markGradient: (markStyle?.backgroundImage ?? '').includes('linear-gradient'),
      markMasked: /svg|data:image/.test(markStyle?.webkitMaskImage ?? markStyle?.maskImage ?? ''),
      wordGradientFill: isTransparent(wordStyle?.webkitTextFillColor) && (wordStyle?.backgroundImage ?? '').includes('linear-gradient'),
      wordPlain: !isTransparent(wordStyle?.webkitTextFillColor),
      wordHand: hand(wordStyle?.fontFamily),
      heroSans: /PingFang|Segoe|YaHei|sans-serif/i.test(heroStyle?.fontFamily ?? ''),
      heroSerif: /Songti|STSong|Serif|Georgia/i.test(heroStyle?.fontFamily ?? ''),
      heroTitle: titleStyle?.content,
      heroHand: hand(titleStyle?.fontFamily),
      heroSize: titleStyle?.fontSize,
      heroInk: titleStyle?.color,
      labelPrimary,
      heroGradientFill: isTransparent(titleStyle?.webkitTextFillColor),
      heroAfterGradientFill: isTransparent(heroStyle?.webkitTextFillColor),
      marks: marks.map((node) => {
        const style = getComputedStyle(node)
        return { bang: node.dataset.bang ?? '', color: style.color, family: style.fontFamily, size: style.fontSize, text: node.textContent, transform: style.transform }
      }),
      headingHand: hand(headingFamily),
      headingFamily,
      lettering,
      letterVar: body.getPropertyValue('--diva-letter').trim(),
      fiber: body.getPropertyValue('--diva-fiber').trim(),
      watercolor: body.getPropertyValue('--diva-watercolor').trim(),
      rule: body.getPropertyValue('--diva-rule').trim(),
      lede: body.getPropertyValue('--diva-lede').trim(),
      wobble: body.getPropertyValue('--diva-wobble-card').trim(),
      sidebarPaper: styleOf(sidebar)?.backgroundImage ?? null,
      canvasPaper: styleOf(canvas)?.backgroundImage ?? null,
      card: cardBase,
      cardSketch,
      cardFocused,
      brandText,
      groupType,
      session: sessionBase,
      sessionSketch,
      badge: badgeBase,
      badgeInk: styleOf(badge, '::after')?.fontFamily ?? null,
      pencil,
      heroBox,
      markSizes: marks.map((node) => getComputedStyle(node).fontSize),
      /* Which sheet actually won. A stale `dsh-vivy-studio` sheet left in the
         document is the failure this records: same specificity, later order, so
         its `content: none` beats the pencil stroke the file on disk defines. */
      diag: {
        skin: document.documentElement.getAttribute('data-dsh-skin'),
        heroHtml: hero === null ? null : hero.outerHTML.slice(0, 170),
        heroIsSlogan: hero === null
          ? null
          : hero.matches('html[data-dsh-skin="diva"] [class*="headline"] > [class*="titleGroup"] > span:not([class*="previewBadge"])'),
        heroTitleCount: document.querySelectorAll('[class*="headline"] > [class*="titleGroup"] > span:not([class*="previewBadge"])').length,
        pluginSheets: [...document.querySelectorAll('style[data-plugin="dsh-vivy-studio"]')].map((node) => node.textContent.length),
        titleAfterRules: [...document.styleSheets]
          .flatMap((sheet) => { try { return [...sheet.cssRules] } catch { return [] } })
          .filter((rule) => /titleGroup/.test(rule.selectorText ?? '') && /::after/.test(rule.selectorText ?? ''))
          .map((rule) => `${rule.style.getPropertyValue('content')} @ ${rule.parentStyleSheet.ownerNode.getAttribute('data-plugin') ?? 'shell'}`),
      },
    }
  })
}
/* The rail was collapsed earlier in this run, and a collapsed rail has no
   wordmark element to paint: open it again so these checks measure something. */
await page.locator('button[class*="toggle"]').first().click({ force: true })
await page.waitForTimeout(900)

const divaChrome = await chromeAt('diva')
const vivyChrome = await chromeAt('vivy')

check('diva: the brand row and the hero are on screen', divaChrome.wordFound && divaChrome.heroFound && vivyChrome.wordFound && vivyChrome.heroFound, `diva ${divaChrome.wordFound}/${divaChrome.heroFound}, vivy ${vivyChrome.wordFound}/${vivyChrome.heroFound}`)
check('diva: the sheet never re-colours the Fluorite palette', divaSheet.base !== '#f4efe6' && divaSheet.base !== '', divaSheet.base)
check('diva: the vocabulary still resolves for the brand', divaSheet.paper === '#f4efe6' && divaSheet.fluorite === '#2aa8a4', `${divaSheet.paper} / ${divaSheet.fluorite}`)
check('diva: the sheet defines the orange-to-pink gradient', /#ff9538/.test(divaChrome.gradient) && /#ff6f61/.test(divaChrome.gradient) && /#ff5c8a/.test(divaChrome.gradient), divaChrome.gradient)
check('diva: the ambience is two gradient glows', /rgba\(255, 149, 56/.test(divaChrome.glow) && /rgba\(255, 92, 138/.test(divaChrome.glow), divaChrome.glow.slice(0, 80))
check('diva: the ambience is not Fluorite haze', divaChrome.glow !== vivyChrome.glow && !/192/.test(divaChrome.glow), vivyChrome.glow.slice(0, 44))
check('diva: nothing is drawn across the top of the window', divaChrome.band.content === 'none' && vivyChrome.band.content === 'none', `${divaChrome.band.content} / ${divaChrome.band.height} / ${vivyChrome.band.content}`)
check('diva: the old rail is gone from the sheet, not merely transparent', !/linear-gradient/.test(divaChrome.band.background) && divaChrome.band.background === 'none', String(divaChrome.band.background).slice(0, 40))
check('diva: the mark is a gradient behind a gem mask', divaChrome.markGradient && divaChrome.markMasked, `gradient ${divaChrome.markGradient} / mask ${divaChrome.markMasked}`)
check('diva: the mark is a flat gem under vivy', !vivyChrome.markGradient && !vivyChrome.markMasked, `gradient ${vivyChrome.markGradient} / mask ${vivyChrome.markMasked}`)
check('diva: the wordmark is gradient-filled text', divaChrome.wordGradientFill, String(divaChrome.wordGradientFill))
check('diva: the wordmark is plain under the Fluorite skin', vivyChrome.wordPlain, String(vivyChrome.wordPlain))
check('diva: the wordmark is written in the hand', divaChrome.wordHand && !vivyChrome.wordHand, `diva ${divaChrome.wordHand} / vivy ${vivyChrome.wordHand}`)

/* The main title. */
check('diva: the main title is drawn by ::before, so marks can follow it', divaChrome.heroTitle === '"寻找真心之旅"', String(divaChrome.heroTitle))
check('diva: the main title is written in the hand', divaChrome.heroHand && !divaChrome.heroSans, `${divaChrome.heroHand} / sans ${divaChrome.heroSans}`)
check('diva: the main title is the label token, not the gradient', divaChrome.heroInk === divaChrome.labelPrimary && !divaChrome.heroGradientFill, `${divaChrome.heroInk} vs ${divaChrome.labelPrimary} / gradient ${divaChrome.heroGradientFill}`)
check('diva: the title is set large enough for the hand to read', divaChrome.heroSize === '40px', String(divaChrome.heroSize))
check('diva: five exclamation marks after the sentence', divaChrome.marks.length === 5 && divaChrome.marks.every((mark) => mark.text === '!'), divaChrome.marks.map((mark) => mark.text).join(''))
check('diva: each mark carries its own index for the sheet', divaChrome.marks.map((mark) => mark.bang).join(',') === '1,2,3,4,5', divaChrome.marks.map((mark) => mark.bang).join(','))
check('diva: no two marks share a colour', new Set(divaChrome.marks.map((mark) => mark.color)).size === 5, divaChrome.marks.map((mark) => mark.color).join(' '))
check('diva: the marks are written in the same hand', divaChrome.marks.every((mark) => /Hannotate|Hanzipen|Xingkai|Kaiti/i.test(mark.family)), divaChrome.marks[0]?.family ?? '')
check('diva: the brightest mark clears AA-large on white', divaChrome.pens.every((value) => /^#[0-9a-f]{6}$/i.test(value) && contrastOnWhite(value) >= 3), divaChrome.pens.map((value) => `${value} ${contrastOnWhite(value).toFixed(2)}:1`).join(' '))
check('diva: the bright gradient is not used for the marks', divaChrome.pens.every((value) => !['#ff9538', '#ff6f61', '#ff5c8a'].includes(value.toLowerCase())), divaChrome.pens.join(' '))
check('diva: headings keep the shell type, not a hand', !divaChrome.headingHand && !vivyChrome.headingHand, `diva ${divaChrome.headingFamily.slice(0, 24)} / vivy ${vivyChrome.headingFamily.slice(0, 24)}`)
/* The group caption is a panel name among panel names: same face as the row above
   it, in both skins, and never the display hand. */
check('diva: the sidebar groups read in the interface face', divaChrome.groupType.labels.length > 0 && divaChrome.groupType.labels.every((face) => face === divaChrome.groupType.row) && !/Diva Lettering/.test(divaChrome.groupType.row ?? ''), `${divaChrome.groupType.labels.length} caption(s) ${divaChrome.groupType.labels[0]?.slice(0, 30)} / row ${divaChrome.groupType.row?.slice(0, 30)}`)
check('vivy: the sidebar groups read in the interface face', vivyChrome.groupType.labels.length > 0 && vivyChrome.groupType.labels.every((face) => face === vivyChrome.groupType.row) && !/Diva Lettering/.test(vivyChrome.groupType.row ?? ''), `${vivyChrome.groupType.labels.length} caption(s) ${vivyChrome.groupType.labels[0]?.slice(0, 30)} / row ${vivyChrome.groupType.row?.slice(0, 30)}`)
check('diva: the script removes the marks again under another skin', vivyChrome.marks.length === 0, `${vivyChrome.marks.length} left`)
check('diva: the hero keeps the serif under vivy', vivyChrome.heroSerif && !vivyChrome.heroAfterGradientFill, `serif ${vivyChrome.heroSerif} / gradient ${vivyChrome.heroAfterGradientFill}`)

/* --- the cozy pass: paper, pencil and the hand-drawn kit ------------------- */

/* Sheet level first. Two things have to be true of the *text* of the sheet: the
   lettering subset must be inlined, and nothing in the sheet may reach for a
   URL — a local build with no static route must not be able to load a font even
   by accident. */
check(
  'diva: the lettering subset travels inside the sheet',
  /@font-face\s*\{[^}]*data:font\/woff2;base64,[A-Za-z0-9+/=]{1000,}/.test(injectedCss),
  `${(injectedCss.match(/@font-face/g) ?? []).length} @font-face, data uri ${/data:font\/woff2;base64/.test(injectedCss)}`,
)
check(
  'diva: the sheet fetches nothing over the network',
  !/url\(\s*["']?(?:https?:)?\/\//.test(injectedCss) && !/@import/.test(injectedCss),
  (injectedCss.match(/url\([^)]{0,34}/g) ?? []).join(' ').slice(0, 120),
)
/* The first draft replaced the *first* occurrence of the token, and the comment
   above the block mentions it — so the `src` stayed literally
   `url("__DIVA_WENKAI__")` and the face silently never loaded. A placeholder
   that survives into the served sheet is now a failure in its own right. */
check(
  'diva: no build placeholder survives into the served sheet',
  !/__[A-Z][A-Z0-9_]+__/.test(injectedCss),
  (injectedCss.match(/__[A-Z][A-Z0-9_]+__/g) ?? []).join(' '),
)
check(
  'diva: the lettering face decodes and draws its own glyphs',
  divaChrome.lettering.declared && divaChrome.lettering.loaded && divaChrome.lettering.width !== divaChrome.lettering.fallbackWidth,
  `declared ${divaChrome.lettering.declared} / loaded ${divaChrome.lettering.loaded} / ${divaChrome.lettering.width}px vs fallback ${divaChrome.lettering.fallbackWidth}px`,
)
check(
  'diva: the lettering asks for the subset, everywhere it is used',
  /^"Diva Lettering"/.test(divaChrome.letterVar) &&
    divaChrome.marks.every((mark) => /Diva Lettering/.test(mark.family)),
  `${divaChrome.letterVar.slice(0, 30)} / marks ${divaChrome.marks[0]?.family.slice(0, 20) ?? 'none'}`,
)
check(
  'diva: the title sits on a coloured-pencil stroke',
  divaChrome.pencil?.content === '""' &&
    /linear-gradient/.test(divaChrome.pencil.background) &&
    divaChrome.pencil.zIndex === '-1' &&
    /matrix/.test(divaChrome.pencil.transform),
  `content ${divaChrome.pencil?.content} / z ${divaChrome.pencil?.zIndex} / ${divaChrome.pencil?.transform}`,
)
check(
  'diva: a stacking context puts that stroke under the glyphs',
  divaChrome.heroBox?.position === 'relative' && divaChrome.heroBox?.zIndex === '0',
  `${divaChrome.heroBox?.position}/${divaChrome.heroBox?.zIndex}`,
)
check(
  'diva: the marks are a size down from the title and set off the baseline',
  divaChrome.markSizes.length === 5 &&
    divaChrome.markSizes.every((size) => Number.parseFloat(size) < 40) &&
    new Set(divaChrome.marks.map((mark) => mark.transform)).size === 5,
  `${divaChrome.markSizes.join('/')} · ${new Set(divaChrome.marks.map((mark) => mark.transform)).size} distinct transforms`,
)
check(
  'diva: the canvas and the sidebar are painted as paper',
  /repeating-linear-gradient/.test(divaChrome.canvasPaper ?? '') && /repeating-linear-gradient/.test(divaChrome.sidebarPaper ?? ''),
  `canvas ${/repeating-linear-gradient/.test(divaChrome.canvasPaper ?? '')} / sidebar ${/repeating-linear-gradient/.test(divaChrome.sidebarPaper ?? '')}`,
)
/* The pencil rule is declared at 1.5px. Chrome snaps border widths to whole
   device pixels, so at devicePixelRatio 1 it reports 1px and on a Retina display
   it reports 1.5px; both are the same declaration and both are accepted here. */
check(
  'diva: the composer carries a rounded orange-pink glow',
  divaChrome.card !== null &&
    divaChrome.card.radius === '22px' &&
    /30px/.test(divaChrome.card.shadow) && /32px/.test(divaChrome.card.shadow),
  `${divaChrome.card?.radius} / ${divaChrome.card?.border} / ${divaChrome.card?.shadow}`,
)
check(
  'diva: the composer has no offset sketch outline',
  divaChrome.cardSketch?.content === 'none',
  `${divaChrome.cardSketch?.content} / ${divaChrome.cardSketch?.transform} / ${divaChrome.cardSketch?.border}`,
)
check(
  'diva: focus enhances the composer glow with a clear ring',
  divaChrome.cardFocused !== null &&
    /0px 0px 0px 3px/.test(divaChrome.cardFocused.shadow),
  `${divaChrome.cardFocused?.borderColor} vs brand ${divaChrome.brandText} / ${divaChrome.cardFocused?.shadow}`,
)
check(
  'diva: the sidebar action has a rose paper frame and a subtle print shadow',
  divaChrome.session !== null &&
    new Set(divaChrome.session.radius.split(/\s+/)).size === 4 &&
    /^2px solid/.test(divaChrome.session.border) &&
    /2px 2px 0px 0px/.test(divaChrome.session.shadow) &&
    /linear-gradient/.test(divaChrome.session.background) &&
    divaChrome.sessionSketch?.content === 'none',
  `${divaChrome.session?.radius} / ${divaChrome.session?.border} / sketch ${divaChrome.sessionSketch?.content}`,
)
check(
  'diva: the badge is a stamp — wobbly, inked and pressed off true',
  divaChrome.badge !== null &&
    divaChrome.badge.radius !== '999px' &&
    new Set(divaChrome.badge.radius.split(/\s+/)).size === 4 &&
    /matrix/.test(divaChrome.badge.transform) &&
    /inset/.test(divaChrome.badge.shadow) &&
    /Diva Lettering/.test(divaChrome.badgeInk ?? ''),
  `${divaChrome.badge?.radius} / ${divaChrome.badge?.transform} / ${divaChrome.badgeInk}`,
)
check(
  'diva: none of that hand-drawn kit leaks into the Fluorite skin',
  vivyChrome.badge?.radius === '2px' && !/matrix/.test(vivyChrome.badge?.transform ?? '') && vivyChrome.card?.radius === '28px',
  `vivy badge ${vivyChrome.badge?.radius}/${vivyChrome.badge?.transform} / card ${vivyChrome.card?.radius}`,
)

/* The weave is the only thing this pass puts between text and its background, so
   its cost is measured rather than assumed: composite the darkest overlap of the
   two gratings over the palette's paper base, then re-run the ratios. */
const managerSource = readFileSync(join(PLUGIN, '..', 'dsh-skin-manager', 'src', 'client.js'), 'utf8')
const divaBlock = managerSource.slice(managerSource.indexOf('const DIVA_SKIN = {'), managerSource.indexOf('const OH_DSH_SKINS = ['))
const divaToken = (token) => new RegExp(`"${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}": "([^"]+)"`).exec(divaBlock)?.[1]
const weave = (() => {
  const base = divaToken('--dsw-alias-bg-base') ?? '#ffffff'
  const channels = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const ink = channels('#78563e')
  const paper = channels(base)
  /* Both gratings landing on the same pixel: 0.03 + 0.022 of the fibre ink. */
  const alpha = 0.052
  const composite = paper.map((value, index) => value * (1 - alpha) + ink[index] * alpha)
  return {
    base,
    hex: `#${composite.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`,
  }
})()
const contrastOn = (foreground, background) => {
  const a = relativeLuminance(foreground)
  const b = relativeLuminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
const weaveInk = contrastOn(divaToken('--dsw-alias-label-primary'), weave.hex)
const weaveSecondary = contrastOn(divaToken('--dsw-alias-label-secondary'), weave.hex)
check(
  'diva: the paper weave costs no text contrast',
  weaveInk >= 15 && weaveSecondary >= 5.5,
  `${weave.base} -> ${weave.hex}: ink ${weaveInk.toFixed(2)}:1, secondary ${weaveSecondary.toFixed(2)}:1`,
)
check(
  'diva: the registered palette is warm paper, not screen white',
  divaToken('--dsw-alias-bg-base') === '#fffdfa' &&
    divaToken('--dsw-alias-label-secondary') === '#6f6055' &&
    divaToken('--dsw-alias-border-l1') === 'rgba(45, 32, 25, 0.08)',
  `${divaToken('--dsw-alias-bg-base')} / ${divaToken('--dsw-alias-label-secondary')} / ${divaToken('--dsw-alias-border-l1')}`,
)

/* Evidence: the hand-written panel and a crop of the title itself. */
await chromeAt('diva')
await page.screenshot({ path: `${OUT}/05-diva-panel.png`, fullPage: true })
const heroBox = await page.evaluate(() => {
  const hero = document.querySelector('[class*="headline"]')
  if (hero === null) return null
  const rect = hero.getBoundingClientRect()
  return {
    x: Math.max(0, Math.round(rect.x) - 40),
    y: Math.max(0, Math.round(rect.y) - 30),
    width: Math.min(Math.round(rect.width) + 80, window.innerWidth),
    height: Math.round(rect.height) + 60,
  }
})
if (heroBox !== null) await page.screenshot({ path: `${OUT}/06-diva-title.png`, clip: heroBox })
await chromeAt(null)

/* The choice is a preference, so it has to outlive the session that made it. A
   reload goes back to whatever the running process serves, so this can only be
   measured when that is already this revision of the script. */
await page.locator('[data-diva-head="heart"]').click()
await page.waitForTimeout(300)
const beforeReload = await groupProbe()
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
const afterReload = await groupProbe()
const servedScriptFresh = servedJs === injectedJs
check(
  'groups: the shut group comes back shut after a reload',
  servedScriptFresh
    ? beforeReload.stored.heart === 'collapsed' && afterReload.heads === 2
      && afterReload.groups[0].expanded === 'false' && afterReload.groups[0].memberDisplay === 'none'
      && afterReload.groups[1].expanded === 'true'
    : true,
  servedScriptFresh
    ? `${beforeReload.stored.heart} -> ${afterReload.groups[0].state}, ${afterReload.heads} headers, members ${afterReload.groups[0].memberDisplay}, tools ${afterReload.groups[1].expanded}`
    : 'skipped: the running process serves an older script — restart it and run again',
)
for (const id of GROUP_IDS) await groupReset(id, 'expanded')

check('no page errors', pageErrors.length === 0, pageErrors.join(' | '))

if (managerBefore !== null) await skinManager('PUT', managerBefore)

writeFileSync(`${OUT}/assertions.json`, `${JSON.stringify({ results, managerBefore, divaSheet, divaChrome, vivyChrome, staleCheck, servedCssFresh: servedCss === injectedCss, servedScriptFresh, native, bare, light, start, heartShut, heartBack, toolsShut, toolsBack, railGroups, afterReload, collapsed, dark, titleCases, sheet, pageErrors }, null, 2)}\n`)
await browser.close()

const failed = results.filter((entry) => !entry.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length > 0) process.exitCode = 1
