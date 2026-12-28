// The desktop page's Trusted Types default policy (csp.cjs: require-trusted-types-for 'script').
// Loaded before any other script. Scripts and workers may come only from the app itself (its
// bundle chunks and the blob: workers it builds); the page never turns a string into HTML or code.
(() => {
  const sameOrigin = value => {
    const text = String(value)
    const own = text.startsWith(`blob:${location.origin}/`) || new URL(text, location.href).origin === location.origin
    if (!own || location.origin === 'null')
      throw new TypeError('Blocked script URL')
    return text
  }
  globalThis.trustedTypes?.createPolicy('default', {
    createScriptURL: sameOrigin,
    createHTML: () => {
      throw new TypeError('Blocked HTML')
    },
    createScript: () => {
      throw new TypeError('Blocked script')
    },
  })
})()
