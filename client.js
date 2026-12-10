/**
 * dsh-vivy-studio — browser/desktop client half.
 *
 * Web loads index.html through the Host's webServer.tapIndex(), which already
 * injects <style data-plugin="dsh-vivy-studio"> plus brand.js and sidebar-core.js.
 * Electron Desktop loads index.html directly from app.asar (dsh-app://app/),
 * bypassing tapIndex(). This client module bridges that gap idempotently: if
 * tapIndex() did not run, it fetches the single-source bundle from the Host and
 * applies the exact same stylesheet, favicon, brand script, and sidebar grouping.
 */
window.__ModuleLoader__.load({
  id: 'dsh-vivy-studio',
  factory: () => {
    const STYLE_SELECTOR = 'style[data-plugin="dsh-vivy-studio"]'
    const BUNDLE_API = '/dsh-vivy-studio/api/bundle'

    function applyBundle(bundle) {
      if (typeof document === 'undefined') return
      if (document.querySelector(STYLE_SELECTOR)) return

      const product = typeof bundle.product === 'string' && bundle.product ? bundle.product : 'DIVA'
      window.__VIVY_PRODUCT__ = product
      if (document.title !== product) document.title = product

      if (typeof bundle.gemSvg === 'string' && bundle.gemSvg) {
        const href = `data:image/svg+xml,${encodeURIComponent(bundle.gemSvg)}`
        let icon = document.querySelector('link[rel="icon"]')
        if (!icon) {
          icon = document.createElement('link')
          icon.rel = 'icon'
          document.head.appendChild(icon)
        }
        icon.type = 'image/svg+xml'
        icon.href = href
      }

      if (typeof bundle.css === 'string' && bundle.css) {
        const style = document.createElement('style')
        style.setAttribute('data-plugin', 'dsh-vivy-studio')
        style.textContent = bundle.css
        document.head.appendChild(style)
      }

      for (const code of [bundle.brandJs, bundle.coreJs]) {
        if (typeof code !== 'string' || !code.trim()) continue
        try {
          new Function(code)()
        } catch (error) {
          console.error('[dsh-vivy-studio] client runtime script failed:', error)
        }
      }
    }

    function apply() {
      if (typeof document === 'undefined' || document.querySelector(STYLE_SELECTOR)) return
      fetch(BUNDLE_API, { credentials: 'same-origin' })
        .then((response) => (response.ok ? response.json() : null))
        .then((bundle) => {
          if (bundle && typeof bundle === 'object') applyBundle(bundle)
        })
        .catch((error) => {
          console.warn('[dsh-vivy-studio] failed to load desktop skin bundle:', error)
        })
    }

    return {
      name: 'vivy-studio-skin-client',
      inject: [],
      apply,
    }
  },
})
