/** Demo mode — activated by ?demo query parameter, persisted for the tab lifetime */
let _demo: boolean | null = null

export function isDemoMode(): boolean {
  if (_demo !== null) return _demo
  if (sessionStorage.getItem('cem-demo') === '1') {
    _demo = true
    return true
  }
  if (new URLSearchParams(window.location.search).has('demo')) {
    sessionStorage.setItem('cem-demo', '1')
    _demo = true
    return true
  }
  _demo = false
  return false
}
