import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LiveUpdate } from '../api/live'
import { LiveWorkspace } from './LiveWorkspace'

const api = vi.hoisted(() => ({
  listLiveModels: vi.fn(),
  startLive: vi.fn(),
  pushLive: vi.fn(),
  stopLive: vi.fn(),
}))
const mic = vi.hoisted(() => ({ open: vi.fn(), stop: vi.fn(), feed: null as ((pcm: Int16Array) => void) | null }))

vi.mock('../api/live', async (original) => ({
  ...(await original<typeof import('../api/live')>()),
  ...api,
}))
vi.mock('../lib/microphone', async (original) => ({
  ...(await original<typeof import('../lib/microphone')>()),
  openMicrophone: mic.open,
}))

const PARAKEET = { id: 'custom-parakeet', name: 'Parakeet TDT 0.6B v3', family: 'nemo_transducer' }

function update(partial: Partial<LiveUpdate>): LiveUpdate {
  return { finals: [], partial: null, position_ms: 0, ...partial }
}

beforeEach(() => {
  api.listLiveModels.mockResolvedValue([PARAKEET])
  api.startLive.mockResolvedValue('s1')
  api.stopLive.mockResolvedValue(update({ position_ms: 3000 }))
  mic.open.mockImplementation((onPcm: (pcm: Int16Array) => void) => {
    mic.feed = onPcm
    return Promise.resolve({ stop: mic.stop })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mic.feed = null
})

function renderPage(active = true) {
  return render(<LiveWorkspace active={active} modelsVersion={0} onOpenModels={vi.fn()} />)
}

describe('LiveWorkspace', () => {
  it('sends people to Models when no live model is installed', async () => {
    api.listLiveModels.mockResolvedValue([])
    const onOpenModels = vi.fn()
    render(<LiveWorkspace active modelsVersion={0} onOpenModels={onOpenModels} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ir a Modelos' }))
    expect(onOpenModels).toHaveBeenCalled()
  })

  it('shows the partial line, then the final line, and closes the session', async () => {
    api.pushLive
      .mockResolvedValueOnce(update({ partial: { start_ms: 0, end_ms: 700, text: 'Buenos' }, position_ms: 1000 }))
      .mockResolvedValue(
        update({ finals: [{ start_ms: 0, end_ms: 1400, text: 'Buenos días.' }], position_ms: 2000 }),
      )
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Empezar a escuchar' }))
    await waitFor(() => {
      expect(mic.feed).not.toBeNull()
    })
    expect(api.startLive).toHaveBeenCalledWith('custom-parakeet')
    mic.feed?.(new Int16Array(16_000))
    await screen.findByText('Buenos')
    mic.feed?.(new Int16Array(16_000))
    await screen.findByText('Buenos días.')
    const [, pcm] = api.pushLive.mock.calls[0] as [string, Int16Array]
    expect(pcm.length).toBe(16_000)

    fireEvent.click(screen.getByRole('button', { name: 'Detener' }))
    await waitFor(() => {
      expect(api.stopLive).toHaveBeenCalledWith('s1')
    })
    expect(mic.stop).toHaveBeenCalled()
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Empezar a escuchar' })).disabled).toBe(false)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Copiar' }).disabled).toBe(false)
  })

  it('never sends more than two seconds at once', async () => {
    api.pushLive.mockResolvedValue(update({ position_ms: 1 }))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Empezar a escuchar' }))
    await waitFor(() => {
      expect(mic.feed).not.toBeNull()
    })
    mic.feed?.(new Int16Array(50_000))
    await waitFor(() => {
      expect(api.pushLive).toHaveBeenCalledTimes(2)
    })
    const sizes = api.pushLive.mock.calls.map(([, pcm]) => (pcm as Int16Array).length)
    expect(sizes).toEqual([32_000, 18_000])
  })

  it('explains a refused microphone and frees the session', async () => {
    mic.open.mockRejectedValue(new (await import('../lib/microphone')).MicrophoneError('denied'))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Empezar a escuchar' }))
    await screen.findByText(/no dio permiso para usar el micrófono/)
    expect(api.stopLive).toHaveBeenCalledWith('s1')
  })

  it('stops listening when the page is left', async () => {
    const { rerender } = renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Empezar a escuchar' }))
    await waitFor(() => {
      expect(mic.feed).not.toBeNull()
    })
    rerender(<LiveWorkspace active={false} modelsVersion={0} onOpenModels={vi.fn()} />)
    await waitFor(() => {
      expect(api.stopLive).toHaveBeenCalledWith('s1')
    })
    expect(mic.stop).toHaveBeenCalled()
  })
})
