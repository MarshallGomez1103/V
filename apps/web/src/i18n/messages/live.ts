import type { Catalog } from '../messages'

export const live = {
  'live.loading': ['Buscando modelos…', 'Looking for models…'],
  'live.loadFailed': ['No se pudieron cargar los modelos', 'Could not load the models'],
  'live.retry': ['Reintentar', 'Retry'],
  'live.empty.title': ['No hay un modelo para transcribir en vivo', 'No model for live transcription'],
  'live.empty.body': [
    'Importa Parakeet TDT 0.6B v3 (sherpa-onnx) en Modelos. Corre en este equipo, sin Internet, y entiende español e inglés.',
    'Import Parakeet TDT 0.6B v3 (sherpa-onnx) in Models. It runs on this computer, offline, and understands Spanish and English.',
  ],
  'live.empty.action': ['Ir a Modelos', 'Go to Models'],

  'live.model': ['Modelo', 'Model'],
  'live.start': ['Empezar a escuchar', 'Start listening'],
  'live.stop': ['Detener', 'Stop'],
  'live.starting': ['Cargando el modelo…', 'Loading the model…'],
  'live.stopping': ['Terminando la última frase…', 'Finishing the last sentence…'],
  'live.listening': ['Escuchando · {time}', 'Listening · {time}'],
  'live.latency': ['Respuesta del modelo: {seconds} s', 'Model response: {seconds} s'],
  'live.idle': [
    'El texto aparece mientras hablas; cada pausa cierra una frase.',
    'Text appears while you speak; each pause closes a sentence.',
  ],

  'live.text.title': ['Transcripción', 'Transcript'],
  'live.text.empty': ['Aún no hay texto.', 'No text yet.'],
  'live.copy': ['Copiar', 'Copy'],
  'live.copied': ['Copiado', 'Copied'],
  'live.download': ['Descargar .txt', 'Download .txt'],
  'live.clear': ['Borrar', 'Clear'],
  'live.fileName': ['transcripcion-en-vivo', 'live-transcript'],

  'live.error.title': ['Se detuvo la transcripción en vivo', 'Live transcription stopped'],
  'live.error.insecure': [
    'El navegador solo da el micrófono en http://localhost o con HTTPS. Abre V en este mismo equipo.',
    'The browser only gives the microphone on http://localhost or over HTTPS. Open V on this same computer.',
  ],
  'live.error.denied': [
    'El navegador no dio permiso para usar el micrófono. Permítelo en la barra de direcciones y vuelve a empezar.',
    'The browser did not allow the microphone. Allow it in the address bar and start again.',
  ],
  'live.error.unavailable': ['No se encontró un micrófono que funcione.', 'No working microphone was found.'],
  'live.error.live_session_active': [
    'Ya hay una transcripción en vivo abierta en otra pestaña.',
    'A live transcription is already open in another tab.',
  ],
  'live.error.live_model_not_installed': [
    'Ese modelo ya no está instalado.',
    'That model is no longer installed.',
  ],
  'live.error.live_session_not_found': [
    'La sesión se cerró por inactividad.',
    'The session closed after a period without audio.',
  ],
  'live.error.other': [
    'El motor de voz dejó de responder. El texto de arriba se conserva.',
    'The speech engine stopped answering. The text above is kept.',
  ],
} as const satisfies Catalog
