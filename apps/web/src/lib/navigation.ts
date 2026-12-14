import type { MessageKey } from '../i18n/messages'

/**
 * Rutas por hash, sin librería: `#/` Home, `#/nueva`, `#/t/<jobId>` (espacio de trabajo),
 * `#/p/<projectId>` (proyecto con varias grabaciones), `#/vivo` (transcripción en vivo), `#/speak` (texto a voz), `#/modelos`, `#/proveedores`, `#/papelera`. El hash entra en el historial del navegador, así que
 * Atrás/Adelante y recargar funcionan sin código extra.
 */
export type Route =
  | { name: 'home' }
  | { name: 'carpeta'; folderId: string }
  | { name: 'nueva' }
  | { name: 'trabajo'; jobId: string }
  | { name: 'proyecto'; projectId: string }
  | { name: 'vivo' }
  | { name: 'speak' }
  | { name: 'modelos' }
  | { name: 'proveedores' }
  | { name: 'papelera' }

export type RouteName = Route['name']

export const HOME: Route = { name: 'home' }

export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/'
    case 'carpeta':
      return '#/f/' + encodeURIComponent(route.folderId)
    case 'nueva':
      return '#/nueva'
    case 'trabajo':
      return '#/t/' + encodeURIComponent(route.jobId)
    case 'proyecto':
      return '#/p/' + encodeURIComponent(route.projectId)
    case 'vivo':
      return '#/vivo'
    case 'speak':
      return '#/speak'
    case 'modelos':
      return '#/modelos'
    case 'proveedores':
      return '#/proveedores'
    case 'papelera':
      return '#/papelera'
  }
}

/** Hash → ruta. Lo desconocido y el hash vacío caen en Home; `#transcribir` (v2) en Nueva. */
export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, '').replace(/\/+$/, '')
  if (path === '') {
    return HOME
  }
  const [head = '', ...rest] = path.split('/')
  if (head === 't' || head === 'p' || head === 'f') {
    try {
      const id = decodeURIComponent(rest.join('/'))
      if (id === '') {
        return HOME
      }
      if (head === 't') return { name: 'trabajo', jobId: id }
      if (head === 'f') return { name: 'carpeta', folderId: id }
      return { name: 'proyecto', projectId: id }
    } catch {
      return HOME
    }
  }
  if (rest.length > 0) {
    return HOME
  }
  switch (head) {
    case 'nueva':
    case 'transcribir':
      return { name: 'nueva' }
    case 'vivo':
      return { name: 'vivo' }
    case 'speak':
      return { name: 'speak' }
    case 'modelos':
      return { name: 'modelos' }
    case 'proveedores':
      return { name: 'proveedores' }
    case 'papelera':
      return { name: 'papelera' }
    default:
      return HOME
  }
}

export function sameRoute(a: Route, b: Route): boolean {
  return routeToHash(a) === routeToHash(b)
}

/** Entradas de la navegación superior (el espacio de trabajo cuelga de Inicio). */
export const NAV_ITEMS: readonly { route: Route; label: MessageKey }[] = [
  { route: HOME, label: 'nav.inicio' },
  { route: { name: 'nueva' }, label: 'nav.transcribir' },
  { route: { name: 'vivo' }, label: 'nav.vivo' },
  { route: { name: 'speak' }, label: 'nav.voz' },
  { route: { name: 'modelos' }, label: 'nav.modelos' },
  { route: { name: 'proveedores' }, label: 'nav.proveedores' },
]

/** ¿Esta entrada del menú es la sección actual? */
export function isCurrent(item: Route, current: Route): boolean {
  const underHome = current.name === 'trabajo' || current.name === 'proyecto' || current.name === 'carpeta' || current.name === 'papelera'
  return item.name === current.name || (item.name === 'home' && underHome)
}
