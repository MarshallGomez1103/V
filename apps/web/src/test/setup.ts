import { configure } from '@testing-library/react'
import { beforeEach } from 'vitest'

import { setLang } from '../i18n/i18n'
import { setAccent, setDesign, setThemePreference } from '../theme/appearance'

// Las pruebas fijan español (el idioma por defecto sigue a `navigator.language`).
beforeEach(() => {
  setLang('es')
  setThemePreference('system')
  setAccent('blue')
  setDesign('carbon')
})

// jsdom no implementa matchMedia ni ResizeObserver, que Carbon y el tema usan.
if (typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })
}

if (typeof window.ResizeObserver !== 'function') {
  window.ResizeObserver = class ResizeObserver {
    observe() {
      return undefined
    }
    unobserve() {
      return undefined
    }
    disconnect() {
      return undefined
    }
  }
}

// Los desplegables de Carbon (Dropdown) llaman a scrollIntoView, que jsdom no trae.
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => undefined
}

// El Popover de Carbon (detrás de cada OverflowMenu e IconButton) lee dos propiedades
// --cds-popover-* con getComputedStyle en cada render. jsdom las busca subiendo por todos
// los ancestros y tarda segundos por llamada en la app completa; en las pruebas no hay hoja
// de estilos que las defina, así que la respuesta siempre es '' y se da directamente.
const computedStyle = window.getComputedStyle.bind(window)
window.getComputedStyle = (element: Element, pseudoElement?: string | null): CSSStyleDeclaration => {
  const style = computedStyle(element, pseudoElement)
  const getPropertyValue = style.getPropertyValue.bind(style)
  style.getPropertyValue = (property: string): string =>
    property.startsWith('--cds-popover-') ? '' : getPropertyValue(property)
  return style
}

// Los flujos de la app cargan varias peticiones simuladas en cadena: 1 s (el valor por
// defecto) se queda corto en máquinas o runners lentos.
configure({ asyncUtilTimeout: 4000 })
