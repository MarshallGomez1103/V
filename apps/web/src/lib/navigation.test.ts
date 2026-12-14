import { describe, expect, it } from 'vitest'

import { isCurrent, NAV_ITEMS, parseRoute, routeToHash, type Route } from './navigation'

describe('rutas por hash', () => {
  it('el hash vacío y desconocido llevan a Home', () => {
    for (const hash of ['', '#', '#/', '#/nada', '#/modelos/x', '#/t/', '#/t', '#/p/', '#/p']) {
      expect(parseRoute(hash)).toEqual({ name: 'home' })
    }
  })

  it('reconoce las rutas de la app y el hash antiguo de Transcribir', () => {
    expect(parseRoute('#/nueva')).toEqual({ name: 'nueva' })
    expect(parseRoute('#transcribir')).toEqual({ name: 'nueva' })
    expect(parseRoute('#/modelos')).toEqual({ name: 'modelos' })
    expect(parseRoute('#modelos')).toEqual({ name: 'modelos' })
    expect(parseRoute('#/proveedores')).toEqual({ name: 'proveedores' })
    expect(parseRoute('#/papelera')).toEqual({ name: 'papelera' })
    expect(parseRoute('#/speak')).toEqual({ name: 'speak' })
    expect(parseRoute('#speak')).toEqual({ name: 'speak' })
    expect(parseRoute('#/speak/x')).toEqual({ name: 'home' })
  })

  it('#/t/<id> abre un trabajo y decodifica el id', () => {
    expect(parseRoute('#/t/job-1')).toEqual({ name: 'trabajo', jobId: 'job-1' })
    expect(parseRoute('#/t/a%20b')).toEqual({ name: 'trabajo', jobId: 'a b' })
    expect(parseRoute('#/t/%E0%A4%A')).toEqual({ name: 'home' })
  })

  it('#/p/<id> abre un proyecto y decodifica el id', () => {
    expect(parseRoute('#/p/abc')).toEqual({ name: 'proyecto', projectId: 'abc' })
    expect(parseRoute('#/p/a%20b')).toEqual({ name: 'proyecto', projectId: 'a b' })
    expect(parseRoute('#/p/%E0%A4%A')).toEqual({ name: 'home' })
  })

  it('ida y vuelta hash ↔ ruta', () => {
    const routes: Route[] = [
      { name: 'home' },
      { name: 'nueva' },
      { name: 'trabajo', jobId: 'x/y z' },
      { name: 'proyecto', projectId: 'x/y z' },
      { name: 'speak' },
      { name: 'modelos' },
      { name: 'proveedores' },
      { name: 'papelera' },
    ]
    for (const route of routes) {
      expect(parseRoute(routeToHash(route))).toEqual(route)
    }
  })

  it('la navegación incluye En vivo y Voz entre Transcribir y Modelos', () => {
    expect(NAV_ITEMS.map((item) => item.route.name)).toEqual([
      'home',
      'nueva',
      'vivo',
      'speak',
      'modelos',
      'proveedores',
    ])
    expect(routeToHash({ name: 'speak' })).toBe('#/speak')
    expect(routeToHash({ name: 'vivo' })).toBe('#/vivo')
    expect(parseRoute('#/vivo')).toEqual({ name: 'vivo' })
    expect(isCurrent({ name: 'speak' }, { name: 'speak' })).toBe(true)
  })

  it('un proyecto cuenta como la sección Inicio', () => {
    const inicio = NAV_ITEMS[0]?.route as Route
    expect(isCurrent(inicio, { name: 'proyecto', projectId: 'p' })).toBe(true)
  })

  it('un trabajo cuenta como la sección Inicio', () => {
    const inicio = NAV_ITEMS[0]?.route as Route
    expect(isCurrent(inicio, { name: 'trabajo', jobId: 'j' })).toBe(true)
    expect(isCurrent({ name: 'modelos' }, { name: 'trabajo', jobId: 'j' })).toBe(false)
  })
})
