import type { Catalog } from '../messages'

export const shell = {
  // Estructura general
  'app.name': ['V', 'V'],
  'app.title': ['V · Voz local', 'V · Local Voice AI'],
  'app.skip': ['Saltar al contenido', 'Skip to content'],

  'nav.sections': ['Secciones de V', 'V sections'],
  'nav.menu': ['Menú de secciones', 'Sections menu'],
  'nav.home': ['V, ir al inicio', 'V, go to the home page'],
  'nav.transcribir': ['Transcribir', 'Transcribe'],
  'nav.vivo': ['En vivo', 'Live'],
  'nav.voz': ['Voz', 'Speak'],
  'nav.modelos': ['Modelos', 'Models'],
  'nav.proveedores': ['Proveedores cloud', 'Cloud providers'],

  'page.transcribir.title': ['Transcribir', 'Transcribe'],
  'page.transcribir.description': [
    'Importa una grabación, elige el motor y obtén texto editable.',
    'Import a recording, pick an engine and get editable text.',
  ],
  'page.transcribir.one': ['Transcribir «{name}»', 'Transcribe “{name}”'],
  'page.transcribir.one.description': [
    'Elige el motor, el tramo y si quieres separar hablantes. El audio ya está en V: no se vuelve a importar.',
    'Pick the engine, the range and whether to separate speakers. The recording is already in V: it is not imported again.',
  ],
  'page.vivo.title': ['Transcribir en vivo', 'Live transcription'],
  'page.vivo.description': [
    'Habla al micrófono y mira el texto mientras hablas. Todo se queda en este equipo.',
    'Speak into the microphone and watch the text as you talk. Everything stays on this computer.',
  ],
  'page.speak.title': ['Texto a voz', 'Text to speech'],
  'page.speak.description': [
    'Escribe o pega un texto y conviértelo en audio con el modelo de voz que elijas.',
    'Type or paste text and turn it into audio with your chosen speech model.',
  ],
  'page.modelos.title': ['Modelos', 'Models'],
  'page.modelos.description': [
    'Instala, reutiliza o elimina los modelos de este equipo. Funcionan sin Internet una vez instalados.',
    'Install, reuse or remove the models on this computer. They work offline once installed.',
  ],
  'page.proveedores.title': ['Proveedores cloud', 'Cloud providers'],
  'page.proveedores.description': [
    'Opcional. Solo si eliges un proveedor para una transcripción concreta, tu audio sale de este equipo.',
    'Optional. Your audio only leaves this computer if you pick a provider for a specific transcription.',
  ],

  // Idioma
  'lang.label': ['Idioma', 'Language'],
  'lang.es': ['Español', 'Español'],
  'lang.en': ['English', 'English'],

  // Apariencia
  'settings.label': ['Ajustes', 'Settings'],
  'settings.version': ['Versión {version}', 'Version {version}'],
  'appearance.design': ['Sistema de diseño', 'Design system'],
  'design.carbon': ['Carbon', 'Carbon'],
  'design.carbon.hint': [
    'IBM Carbon: esquinas rectas y colores planos. Es el diseño por defecto.',
    'IBM Carbon: square corners and flat colors. This is the default design.',
  ],
  'design.m3': ['Material 3', 'Material 3'],
  'design.m3.hint': [
    'Material Design 3 de Google: esquinas redondeadas, botones de píldora y colores derivados del acento. Solo cambia el aspecto, no las funciones.',
    'Google Material Design 3: rounded corners, pill buttons and colors derived from the accent. It only changes the look, not the features.',
  ],
  'appearance.theme': ['Tema', 'Theme'],
  'appearance.accent': ['Color de acento', 'Accent color'],
  'theme.system': ['Automático', 'Automatic'],
  'theme.system.hint': [
    'Sigue al sistema: Gray 100 si es oscuro, Gray 10 si es claro.',
    'Follows the system: Gray 100 when dark, Gray 10 when light.',
  ],
  'theme.white': ['White', 'White'],
  'theme.g10': ['Gray 10', 'Gray 10'],
  'theme.g90': ['Gray 90', 'Gray 90'],
  'theme.g100': ['Gray 100', 'Gray 100'],
  'accent.blue': ['Azul', 'Blue'],
  'accent.teal': ['Turquesa', 'Teal'],
  'accent.green': ['Verde', 'Green'],
  'accent.purple': ['Morado', 'Purple'],
  'accent.magenta': ['Magenta', 'Magenta'],
  'accent.red': ['Rojo', 'Red'],
  'accent.orange': ['Naranja', 'Orange'],
  'accent.neutral': ['Neutro', 'Neutral'],

  'shortcut.title': ['Icono de escritorio', 'Desktop icon'],
  'shortcut.create': ['Crear icono en el escritorio', 'Create desktop icon'],
  'shortcut.recreate': ['Volver a crearlo', 'Create it again'],
  'shortcut.help': [
    'Abre V con un doble clic, sin buscar la carpeta.',
    'Opens V with a double click, without finding the folder.',
  ],
  'shortcut.exists': [
    'Ya hay un icono en el escritorio.',
    'There is already an icon on the desktop.',
  ],
  'shortcut.created': ['Icono creado en el escritorio.', 'Icon created on the desktop.'],
  'shortcut.failed': [
    'No se pudo crear el icono. Inténtalo de nuevo.',
    'Could not create the icon. Try again.',
  ],
  'shortcut.broken': [
    'El acceso directo apunta a una carpeta que ya no existe: vuelve a crearlo.',
    'The shortcut points to a folder that no longer exists: create it again.',
  ],
  'shortcut.remove': ['Quitar acceso directo', 'Remove shortcut'],
  'shortcut.removeConfirm': [
    '¿Quitar el acceso directo del escritorio y del menú de aplicaciones? V sigue instalado.',
    'Remove the shortcut from the desktop and the applications menu? V stays installed.',
  ],
  'shortcut.removeYes': ['Quitar', 'Remove'],
  'shortcut.cancel': ['Cancelar', 'Cancel'],
  'shortcut.removed': ['Acceso directo quitado.', 'Shortcut removed.'],
  'shortcut.removeFailed': [
    'No se pudo quitar el acceso directo. Inténtalo de nuevo.',
    'Could not remove the shortcut. Try again.',
  ],

  'down.title': ['V no responde', 'V is not responding'],
  'down.body': [
    'No hay conexión con el servidor local. Si lo cerraste, ábrelo con el archivo Start-V de la carpeta (start-v-linux.sh en Linux); esta página se reconecta sola. Tus datos siguen guardados en este equipo.',
    'There is no connection to the local server. If you closed it, open it with the Start-V file in the folder (start-v-linux.sh on Linux); this page reconnects on its own. Your data is still saved on this computer.',
  ],
  'down.retry': ['Reintentar ahora', 'Retry now'],

  // Cerrar servidor
  'shutdown.button': ['Cerrar servidor', 'Close server'],
  'shutdown.title': ['¿Cerrar V?', 'Close V?'],
  'shutdown.body': [
    'El servidor local se apaga y esta pestaña deja de responder. Tus grabaciones y transcripciones quedan guardadas.',
    'The local server shuts down and this tab stops responding. Your recordings and transcripts stay saved.',
  ],
  'shutdown.activeJob': [
    'Hay una transcripción en curso. Se detendrá y se reanudará al volver a abrir V.',
    'A transcription is running. It will stop and resume when you open V again.',
  ],
  'shutdown.confirm': ['Cerrar servidor', 'Close server'],
  'shutdown.activeUpload': [
    'Espera a que termine la importación para cerrar V.',
    'Wait for the import to finish before closing V.',
  ],
  'shutdown.cancel': ['Cancelar', 'Cancel'],
  'shutdown.closing': ['Cerrando…', 'Closing…'],
  'shutdown.close': ['Cerrar', 'Close'],
  'shutdown.failed': [
    'No se pudo cerrar desde aquí. Cierra la terminal donde se abrió V (Ctrl+C).',
    'Could not close it from here. Close the terminal where V was started (Ctrl+C).',
  ],
  'closed.title': ['V se cerró', 'V has closed'],
  'closed.body': [
    'Puedes cerrar esta pestaña. Para volver, abre el archivo Start-V de la carpeta (start-v-linux.sh en Linux).',
    'You can close this tab. To come back, open the Start-V file in the folder (start-v-linux.sh on Linux).',
  ],
  'closed.doc': ['V cerrado', 'V closed'],

  // Estado de la API
  'health.offline.title': ['Sin conexión', 'No connection'],
  'health.offline.subtitle': [
    'Inicia el servidor local para conectar la interfaz.',
    'Start the local server to connect the interface.',
  ],
  'health.retry': ['Volver a comprobar', 'Check again'],
  'health.checking': [
    'Comprobando el servidor de este equipo…',
    'Checking the server on this computer…',
  ],
  'health.ok': ['Conectado a V', 'Connected to V'],

  // Términos con tooltip compartidos
  'term.cloud.def': [
    'Este motor envía tu audio a un servicio externo. Los motores locales nunca lo hacen.',
    'This engine sends your audio to an external service. Local engines never do.',
  ],

  // Genéricos
  'common.loading': ['Cargando', 'Loading'],
  'common.close': ['Cerrar', 'Close'],
  'common.cancel': ['Cancelar', 'Cancel'],
  'common.retry': ['Reintentar', 'Retry'],
  'common.save': ['Guardar', 'Save'],
  'common.delete': ['Eliminar', 'Delete'],
  'common.none': ['Ninguno', 'None'],
  'common.unknown': ['Desconocido', 'Unknown'],
  'common.notice.error': ['Error', 'Error'],
  'common.notice.info': ['Información', 'Information'],
  'common.notice.success': ['Correcto', 'Success'],
  'common.notice.warning': ['Advertencia', 'Warning'],
  'common.step.complete': ['Completada', 'Complete'],
  'common.step.incomplete': ['Pendiente', 'Pending'],
  'common.step.current': ['En curso', 'In progress'],
  'common.step.invalid': ['Con error', 'Failed'],
} as const satisfies Catalog
